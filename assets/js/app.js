// GeoBio Atlas: router and pages (map, search, dashboard, dataset page, about).
import { Index, live, getJSON, getText, fmt, esc, cap, DECADES, safeUrl } from './core.js?v=21c4f8a134';
import { loadFootprints, entriesIn, bySize, footprint, geoMask, capSide, GEO_N, FP_ZOOM } from './fp.js?v=21c4f8a134';
import { Atlas, miniMap } from './map.js?v=21c4f8a134';

const app = document.getElementById('app');
const index = new Index();
// Each page gets a number; work that finishes after the reader has moved on is dropped.
let viewToken = 0;
const stale = token => token !== viewToken;
let current = null;

const GL = { vascular_plants: 'Vascular plants', multi_taxon: 'Several groups', algae_protists: 'Algae and protists', other_insects: 'Other insects', fishes: 'Fishes', mammals: 'Mammals', other_invertebrates: 'Other invertebrates', birds: 'Birds', fungi_lichens: 'Fungi and lichens', cnidarians: 'Cnidarians', molluscs: 'Molluscs', reptiles: 'Reptiles', bees: 'Bees', microorganisms: 'Microorganisms', crustaceans: 'Crustaceans', amphibians: 'Amphibians', butterflies_moths: 'Butterflies and moths', beetles: 'Beetles', arachnids: 'Arachnids', pollinators: 'Pollinators', bryophytes: 'Bryophytes' };
const TL = { abundance_monitoring: 'Abundance and monitoring', physiology_behaviour: 'Physiology and behaviour', distribution_ranges: 'Distribution and ranges', unclassified: 'Not classified', interactions: 'Interactions', traits: 'Traits', movement_tracking: 'Movement and tracking', pathogens_parasites: 'Pathogens and parasites', images_sound: 'Images and sound', phylogeny: 'Phylogeny', genetic: 'Genetic', checklists_taxonomy: 'Checklists and taxonomy' };
// Scientific names used to look up a taxon group in GBIF and iNaturalist.
const TAXA = { birds: 'Aves', mammals: 'Mammalia', amphibians: 'Amphibia', reptiles: 'Reptilia', butterflies_moths: 'Lepidoptera', beetles: 'Coleoptera', other_insects: 'Insecta', arachnids: 'Arachnida', molluscs: 'Mollusca', fungi_lichens: 'Fungi', vascular_plants: 'Tracheophyta', cnidarians: 'Cnidaria', bryophytes: 'Bryophyta' };
const WORDS = { bird: 'birds', birds: 'birds', aves: 'birds', mammal: 'mammals', mammals: 'mammals', amphibian: 'amphibians', amphibians: 'amphibians', frogs: 'amphibians', reptile: 'reptiles', reptiles: 'reptiles', butterfly: 'butterflies_moths', butterflies: 'butterflies_moths', moths: 'butterflies_moths', lepidoptera: 'butterflies_moths', beetle: 'beetles', beetles: 'beetles', insect: 'other_insects', insects: 'other_insects', spiders: 'arachnids', arachnids: 'arachnids', molluscs: 'molluscs', fungi: 'fungi_lichens', plants: 'vascular_plants', plant: 'vascular_plants', cnidarians: 'cnidarians', mosses: 'bryophytes', bryophytes: 'bryophytes' };
const FACETS = ['cat', 'theme', 'group', 'gtype', 'btype', 'lic', 'acc', 'decade'];
// Data colours for the two catalogues (a pair checked for colour-vision separation).
const COL = { 1: '#257de0', 2: '#008a17' };
const NON_GLOBAL_GEO = 'c("regional", "multi-continent", "not stated")';
const NON_GLOBAL_BIO = 'c("regional", "multi-continent", "continental", "national", "not stated")';
const glabel = k => GL[k] || cap(k.replace(/_/g, ' '));
const tlabel = k => TL[k] || cap(k.replace(/_/g, ' '));
const hash = (path, params = {}) => { const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined)).toString(); return `#/${path}${s ? '?' + s : ''}`; };
const theName = r => (/^(Asia|Africa|Europe|North America|South America|Oceania|Antarctica)$/.test(r) ? r : 'the ' + r);
const orList = rs => rs.map(theName).join(' or ');
const pct = (n, t) => (t ? `${(100 * n / t).toFixed(n / t < 0.1 ? 1 : 0)}%` : '');
const decs = b => (String(b).split('.')[1] || '').length;
const km = deg => { const x = deg * 111.32; return x >= 10 ? `${fmt(Math.round(x))} km` : x >= 1 ? `${x.toFixed(1)} km` : `${Math.round(x * 1000)} m`; };
const r5 = v => +(+v).toFixed(5);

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
const loadSite = () => Promise.all([getJSON('data/map/site.json'), getJSON('data/map/labels.json'), getJSON('data/map/fp_meta.json')]);

function readFilter(p) {
  const f = {};
  for (const k of FACETS) if (/^\d+$/.test(p.get(k) || '')) f[k] = +p.get(k);
  const regions = (p.get('region') || '').split('|').map(s => s.trim()).filter(Boolean);
  const bb = (p.get('bbox') || '').split(',').map(Number);
  const bbox = bb.length === 4 && bb.every(Number.isFinite) && bb[1] < bb[3] && bb[1] >= -90 && bb[3] <= 90 ? bb : null;
  return { q: (p.get('q') || '').trim(), f, regions, bbox };
}
const hasFilter = F => !!(F.q || Object.keys(F.f).length || F.regions.length);
const filterParams = (F, extra = {}) => ({ q: F.q, ...F.f, region: F.regions.join('|') || null, bbox: F.bbox ? F.bbox.map(r5).join(',') : null, ...extra });

function facetNames(m) {
  return { cat: ['', 'Geospatial', 'Biodiversity'], theme: m.themes.map(cap), group: m.groups.map(glabel), gtype: m.geo_types.map(cap),
    btype: m.bio_types.map(tlabel), lic: m.licences, acc: m.access.map(cap), decade: DECADES, region: m.regions };
}
const FACET_TITLES = { cat: 'Catalogue', theme: 'Theme', group: 'Taxon group', gtype: 'Data type (geospatial)', btype: 'Data type (biodiversity)', lic: 'Licence', acc: 'Access', decade: 'Publication year', region: 'Region' };

// Words describing a filter, for headings and chips: [label, params without it].
function filterChips(F, m) {
  const names = m ? facetNames(m) : null, out = [];
  if (F.q) out.push([`“${F.q}”`, filterParams({ ...F, q: '' })]);
  for (const [k, v] of Object.entries(F.f)) {
    const f = { ...F.f }; delete f[k];
    out.push([`${FACET_TITLES[k]}: ${names ? names[k][v] ?? v : v}`, filterParams({ ...F, f })]);
  }
  if (F.regions.length) out.push([`Region: ${F.regions.filter(x => x !== 'Antarctic Ocean').join(' or ') || F.regions.join(' or ')}`, filterParams({ ...F, regions: [] })]);
  if (F.bbox) out.push([`Area: ${boxLabel(F.bbox, 3)}`, filterParams({ ...F, bbox: null })]);
  return out;
}

// Taxon named by a search, for the GBIF and iNaturalist look-ups.
function taxonOf(F, m) {
  const words = F.q.toLowerCase().split(/\s+/).filter(Boolean), grp = words.map(w => WORDS[w]).find(Boolean);
  if (grp) return TAXA[grp];
  if (F.f.group !== undefined && m) { const k = m.groups[F.f.group]; if (TAXA[k]) return TAXA[k]; }
  return /^[A-Z][a-z]+( [a-z]+)?$/.test(F.q) ? F.q : null;
}

// Biodiversity entries per region key (non-global entries that name one of the key's regions).
function regionCounts(site, res) {
  if (!res) return site.bio_keys.map(b => b.n);
  const m = index.meta, A = index.attr, R = index.regs, global = m.extents.indexOf('global');
  const masks = site.bio_keys.map(b => b.regions.reduce((a, nm) => { const k = m.regions.indexOf(nm); return k >= 0 ? a | (1 << k) : a; }, 0));
  const out = new Array(masks.length).fill(0);
  for (const i of res.ids) {
    if (i < m.bio_offset || ((A[4 * i] >> 3) & 7) === global) continue;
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

// ---------------------------------------------------------------- panel and map explorer (map page and search map tab)
class Panel {
  constructor(el) { this.el = el; this.stack = []; }
  show(render, push = true) { if (push) this.stack.push(render); else this.stack = [render]; this.draw(); }
  back() { if (this.stack.length > 1) this.stack.pop(); this.draw(); }
  draw() { const r = this.stack[this.stack.length - 1]; this.el.scrollTop = 0; if (r) r(this.el, this.stack.length > 1); }
}

// ctx: { atlas, fp, site, labels, meta, panel, F, mask, regionCounts, token, taxon }
function explorer(ctx) {
  const { fp, site, labels } = ctx;
  const backBtn = back => (back ? '<button class="back" type="button">← Back</button>' : '');
  const wireBack = el => el.querySelector('.back')?.addEventListener('click', () => { ctx.atlas.highlightBox(null); ctx.panel.back(); });
  const placeOf = cell => {
    const cc = labels.cc[cell], wa = labels.wa[cell], ct = labels.ct[cell], key = labels.key[cell];
    const regions = key >= 0 ? site.bio_keys[key].regions : [], shown = regions.filter(x => x !== 'Antarctic Ocean');
    const country = cc >= 0 ? labels.names[cc] : '', water = wa >= 0 ? labels.waters[wa] : '', continent = ct >= 0 ? labels.continents[ct] : '';
    return { name: country || water || 'Open ocean', sub: country ? continent : shown.join(' · '), key, regions, shown };
  };
  const sizeLabel = id => {
    const b = footprint(fp, id);
    if (!b) return '';
    const w = b[0] > b[2] ? b[2] + 360 - b[0] : b[2] - b[0], h = b[3] - b[1];
    return w === 0 && h === 0 ? 'point' : `box ${km(Math.max(w, h))} across`;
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
        const meta = [kind, r.year && !r.odd ? r.year : '', r.host, r.cat === 1 ? sizeLabel(r.i) : ''].filter(Boolean).map(esc).join(' · ');
        return `<button type="button" class="ditem" data-i="${r.i}"><b>${esc(r.title)}</b><span>${meta}</span></button>`;
      }).join(''));
      box.querySelectorAll('.ditem:not([data-w])').forEach(b => { b.dataset.w = '1'; b.addEventListener('click', () => ctx.panel.show(details(+b.dataset.i))); });
      box.querySelector('.btn').hidden = shown >= ids.length;
    };
    box.querySelector('.btn').addEventListener('click', more);
    more();
  }

  function taxonBox(el) {
    const name = ctx.taxon;
    if (!name) return;
    el.innerHTML = '<p class="small muted">Asking GBIF and iNaturalist…</p>';
    live.taxon(name).then(t => {
      if (!t) { el.innerHTML = `<p class="small muted">GBIF has no exact name match for “${esc(name)}”.</p>`; return; }
      ctx.atlas.taxonKey = t.key;
      if (ctx.atlas.st.gbif) ctx.atlas.setGbif(true, t.key);
      el.innerHTML = `<p class="small" style="margin:0 0 8px"><b>${esc(t.name)}</b> · ${esc(cap(String(t.rank || '').toLowerCase()))}, GBIF taxon key ${t.key}</p>
        <div class="tiles"><div class="tile"><b>${fmt(t.gbif)}</b><span>occurrence records in GBIF</span></div>${t.inat && t.inat.rg !== null ? `<div class="tile"><b>${fmt(t.inat.rg)}</b><span>research-grade observations on iNaturalist</span></div>` : ''}</div>
        <p class="small muted">Tick “GBIF occurrences” in the map layers to see where GBIF holds records of ${esc(t.name)}. Live counts; research-grade iNaturalist observations with an open licence are also shared with GBIF.</p>
        <div class="links"><a class="pill" href="https://www.gbif.org/occurrence/search?taxon_key=${t.key}" target="_blank" rel="noopener">Search in GBIF ↗</a>${t.inat ? `<a class="pill" href="https://www.inaturalist.org/observations?taxon_id=${t.inat.id}" target="_blank" rel="noopener">Search in iNaturalist ↗</a>` : ''}</div>`;
    }).catch(e => { el.innerHTML = `<p class="small muted">GBIF or iNaturalist did not answer (${esc(e.message)}).</p>`; });
  }

  function overview() {
    return (el, back) => {
      const a = ctx.atlas, v = a.view(), capv = a.st.cap ? capSide(v.tz) : Infinity, world = v.e - v.w >= 359.9 && v.n - v.s >= 170;
      const small = entriesIn(fp, v.w, v.s, v.e, v.n, { mask: ctx.mask, maxSide: capv });
      const large = Number.isFinite(capv) ? entriesIn(fp, v.w, v.s, v.e, v.n, { mask: ctx.mask, minSide: capv }) : new Set();
      const bbox = world ? null : [v.w, v.s, v.e, v.n];
      const listed = world ? (ctx.res ? ctx.res.total : site.stats.geo.entries + site.stats.bio.entries) : listCount(ctx, entriesIn(fp, v.w, v.s, v.e, v.n));
      const chips = filterChips(ctx.F, index.meta).map(c => c[0]).join(' · ');
      const regionsMode = a.st.mode === 'regions';
      el.innerHTML = `${backBtn(back)}<p class="eyebrow">In this view</p><h2 class="ph">${world ? 'The whole world' : esc(boxLabel([v.w, v.s, v.e, v.n], v.tz >= 8 ? 3 : 1))}</h2>
        ${chips ? `<p class="fline">Search: ${esc(chips)}</p>` : ''}${ctx.res?.missing ? `<p class="issue">No entry contains “${esc(ctx.res.missing)}”. Try a shorter or different word.</p>` : ''}${ctx.res?.empty ? '<p class="issue">The words are too common or too short to search.</p>' : ''}
        <div class="tiles"><div class="tile"><b>${fmt(small.size)}</b><span>datasets with a footprint in view${Number.isFinite(capv) && capv < 360 ? `, up to about ${km(capv)} across` : ''}</span></div>
        ${large.size ? `<div class="tile"><b>${fmt(large.size)}</b><span>larger footprints that also overlap the view</span></div>` : ''}</div>
        <a class="btn dark wide" href="${hash('search', filterParams(ctx.F, { bbox: bbox ? bbox.map(r5).join(',') : null }))}">${world ? `List all ${fmt(listed)} entries` : `List the ${fmt(listed)} entries of this view`}</a>
        ${regionsMode ? '<h3>Biodiversity datasets by region</h3><div id="vrg"></div>' : ''}
        <h3>Themes in view</h3><div id="vth"><p class="small muted">Loading…</p></div>
        <h3>Data types in view</h3><div id="vty"></div>
        ${ctx.taxon ? `<h3>Species records for “${esc(ctx.taxon)}”</h3><div id="vtx"></div>` : ''}
        <p class="small muted note">Click a square to list its datasets${a.tileZoom() >= FP_ZOOM ? ', or a point or outline to open one dataset' : `; from zoom level ${FP_ZOOM} each footprint is drawn and can be opened`}. Not on the map: ${fmt(ctx.meta.left_out.total)} geospatial entries (global ones, those without a bounding box and those with a placeholder or known wrong box) and the biodiversity entries without coordinates; the <button type="button" class="linkish" id="toRegions">biodiversity regions</button> layer shows those that name a continent, sea or ocean.</p>`;
      wireBack(el);
      el.querySelector('#toRegions')?.addEventListener('click', () => a.setMode('regions'));
      if (regionsMode) {
        const counts = ctx.regionCounts, items = site.bio_keys.map((b, k) => ({ k, label: b.regions.filter(x => x !== 'Antarctic Ocean').join(' · ') || b.regions.join(' · '), n: counts[k] })).filter(t => t.n > 0).sort((x, y) => y.n - x.n);
        el.querySelector('#vrg').innerHTML = barChart(items, { color: COL[2] });
        el.querySelectorAll('#vrg .brow').forEach((row, j) => { row.style.cursor = 'pointer'; row.addEventListener('click', () => ctx.panel.show(region(items[j].k))); });
      }
      if (ctx.taxon) taxonBox(el.querySelector('#vtx'));
      const token = ctx.token;
      index.init().then(() => {
        if (stale(token) || !el.querySelector('#vth')) return;
        const m = index.meta, th = new Map(), ty = new Map(), all = [...small, ...large];
        for (const i of all) {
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

  function square(info) {
    return (el, back) => {
      const a = ctx.atlas, { box, b } = info.bin, [w, s, e, n] = box, capv = a.st.cap ? capSide(info.z) : Infinity, d = decs(b);
      const small = bySize(fp, entriesIn(fp, w, s, e, n, { mask: ctx.mask, maxSide: capv }));
      const large = Number.isFinite(capv) ? bySize(fp, entriesIn(fp, w, s, e, n, { mask: ctx.mask, minSide: capv })) : [];
      const place = placeOf(info.cell), rb = place.key >= 0 ? place.key : -1, rn = rb >= 0 ? ctx.regionCounts[rb] : 0;
      const listed = listCount(ctx, entriesIn(fp, w, s, e, n));
      const bx = box.map(v => +v.toFixed(d + 1));
      const rcode = `library(geodatacat)\ngd_download()   # once: the full release\nhere <- gd_filter(gd_catalogue(), bbox = c(${bx.join(', ')}),\n                  extent = ${NON_GLOBAL_GEO})`
        + (place.regions.length ? `\n\nlibrary(biodatacat)\nbd_download()   # once: the full release\nnamed <- bd_filter(bd_catalogue(), region = c(${place.regions.map(x => `"${x}"`).join(', ')}),\n                   extent = ${NON_GLOBAL_BIO})` : '');
      const wkt = encodeURIComponent(`POLYGON((${bx[0]} ${bx[1]},${bx[2]} ${bx[1]},${bx[2]} ${bx[3]},${bx[0]} ${bx[3]},${bx[0]} ${bx[1]}))`);
      a.highlightBox(box);
      el.innerHTML = `${backBtn(back)}<p class="eyebrow">${b}° square · ${esc(boxLabel(box, d))}</p><h2 class="ph">${esc(place.name)}</h2>${place.sub ? `<p class="small muted" style="margin:2px 0 0">${esc(place.sub)}</p>` : ''}
        <div class="tiles"><div class="tile"><b>${fmt(small.length)}</b><span>datasets with a footprint in this square${Number.isFinite(capv) && capv < 360 ? `, up to about ${km(capv)} across` : ''}</span></div>
        ${large.length ? `<div class="tile"><b>${fmt(large.length)}</b><span>larger footprints that also cover it</span></div>` : ''}</div>
        <a class="btn dark wide" href="${hash('search', filterParams(ctx.F, { bbox: bx.join(',') }))}">List the ${fmt(listed)} entries of this square</a>
        <h3>Datasets here, smallest footprint first</h3><div id="slist"></div>
        ${large.length ? `<details class="more"><summary>Larger footprints over this square (${fmt(large.length)})</summary><div id="llist"></div></details>` : ''}
        ${rb >= 0 ? `<h3>Biodiversity datasets for ${esc(orList(place.shown.length ? place.shown : place.regions))}</h3>
          <div class="tiles"><div class="tile"><b>${fmt(rn)}</b><span>biodiversity datasets name this region (they give region names, not coordinates)</span></div></div>
          <button class="btn sm" type="button" id="openRegion">Open the region</button>` : '<p class="small muted">No region of the biodiversity catalogue covers this sea.</p>'}
        <h3>Species records in this square</h3><div class="live" id="live">Asking GBIF and iNaturalist…</div>
        <div class="links"><a class="pill" href="https://www.gbif.org/occurrence/search?geometry=${wkt}" target="_blank" rel="noopener">Open in GBIF ↗</a><a class="pill" href="https://www.inaturalist.org/observations?nelat=${bx[3]}&nelng=${bx[2]}&swlat=${bx[1]}&swlng=${bx[0]}" target="_blank" rel="noopener">Open in iNaturalist ↗</a></div>
        <details class="more"><summary>Get these lists in R</summary><pre class="code">${esc(rcode)}</pre><button class="btn sm" type="button" id="copy">Copy R code</button></details>`;
      wireBack(el);
      listInto(el.querySelector('#slist'), small, large.length ? 'Only larger footprints cover this square; open the list below.' : 'No dataset of this selection has a footprint here.');
      const det = el.querySelector('details.more #llist');
      if (det) { let done = false; det.parentElement.addEventListener('toggle', () => { if (!done) { done = true; listInto(det, large, ''); } }); }
      el.querySelector('#openRegion')?.addEventListener('click', () => ctx.panel.show(region(rb)));
      el.querySelector('#copy').addEventListener('click', ev => navigator.clipboard?.writeText(rcode).then(() => { ev.target.textContent = 'Copied'; }, () => {}));
      const token = ctx.token;
      live.cell(bx[0], bx[1], bx[2], bx[3]).then(Lv => {
        if (stale(token) || !el.contains(el.querySelector('#live'))) return;
        const gb = Lv.gbif === null ? 'GBIF did not answer.' : `<strong>${fmt(Lv.gbif)}</strong> GBIF occurrence records.`;
        const na = Lv.obs === null && Lv.species === null ? ' iNaturalist did not answer.' : ` <strong>${Lv.obs === null ? '?' : fmt(Lv.obs)}</strong> iNaturalist observations, with <strong>${Lv.species === null ? '?' : fmt(Lv.species)}</strong> species at research grade.`;
        el.querySelector('#live').innerHTML = `<p style="margin:0 0 8px">${gb}${na}</p>
          ${Lv.top.length ? '<p style="margin:0 0 6px;font-weight:600">Most observed on iNaturalist</p>' + Lv.top.map(x => `<div class="row"><span>${esc(x.common)} <em class="muted">${esc(x.name)}</em></span><span class="num">${fmt(x.count)}</span></div>`).join('') : ''}
          <p class="small muted" style="margin:8px 0 0">Live counts from the GBIF and iNaturalist APIs.</p>`;
      }).catch(() => { const x = el.querySelector('#live'); if (x) x.textContent = 'GBIF or iNaturalist did not answer. Use the links below.'; });
    };
  }

  function spot(ids) {
    return (el, back) => {
      el.innerHTML = `${backBtn(back)}<p class="eyebrow">At this spot</p><h2 class="ph">${fmt(ids.length)} datasets</h2><p class="small muted">Footprints under the pointer, smallest first.</p><div id="hlist"></div>`;
      wireBack(el);
      listInto(el.querySelector('#hlist'), ids, '');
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
      const geoIds = r.cat === 1 ? [r.i] : (fp.bio2geo.get(r.i) || []);
      const box = geoIds.map(g => footprint(fp, g)).find(Boolean) || null;
      const twins = r.cat === 1 ? (fp.geo2bio.get(r.i) || []).map(b => 'BDC-' + String(b - GEO_N).padStart(6, '0')) : geoIds.map(g => 'GDC' + String(g).padStart(7, '0'));
      const fpText = !box ? (r.placeholder ? 'A placeholder box (0, 0, 0, 0) in the source record; not on the map' : r.cat === 2 ? (r.regions.length ? `No coordinates; names ${r.regions.join(', ')}` : 'No coordinates') : r.ext === 'global' ? 'Global; not drawn' : r.issue ? 'Not drawn: see the known issue' : 'No bounding box')
        : box[0] === box[2] && box[1] === box[3] ? `Point at ${box[1].toFixed(4)}, ${box[0].toFixed(4)} (latitude, longitude)` : `Box W ${box[0]}, S ${box[1]}, E ${box[2]}, N ${box[3]}`;
      const labels2 = r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel), types = r.cat === 1 ? r.types.map(cap) : r.types.filter(t => t !== 'unclassified').map(tlabel);
      const rows = [['Data types', types.join(', ') || 'none assigned'], [r.cat === 1 ? 'Themes' : 'Taxon groups', labels2.join(', ') || 'none assigned'],
        ['Creators', r.creators || 'not stated'], [r.cat === 1 ? 'Host' : 'Repository', r.host || 'not stated'], ['Year', r.year ? r.year + (r.odd ? ' (implausible, as published)' : '') : 'not stated'],
        ['Licence and access', `${r.lic} · ${r.acc}`], ['Footprint', fpText], ['Extent', [r.ext, r.regions.join(', ')].filter(Boolean).join(' · ')]];
      if (box) ctx.atlas.highlightBox(box);
      el.innerHTML = `${backBtn(back)}<p class="eyebrow" style="color:${COL[r.cat]}">${r.cat === 1 ? 'Geospatial dataset' : 'Biodiversity dataset'} · ${esc(r.id)}</p>
        <h2 class="ph">${esc(r.title)}</h2>
        <div class="btnrow"><a class="btn accent" href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">Open the dataset ↗</a><a class="btn" href="#/dataset/${r.id}">Full record</a>${box ? '<button class="btn" type="button" id="zoomTo">Zoom to it</button>' : ''}</div>
        <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}
          <dt>Link</dt><dd><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">${esc(r.doi ? 'doi:' + r.doi : r.url)}</a></dd>
          ${twins.length ? `<dt>Also listed as</dt><dd>${twins.slice(0, 12).map(t => `<a href="#/dataset/${t}">${t}</a>`).join(', ')}${twins.length > 12 ? ` and ${fmt(twins.length - 12)} more` : ''}</dd>` : ''}</dl>
        ${r.issue ? `<p class="issue"><strong>Known issue:</strong> ${esc(r.issue)}</p>` : ''}`;
      wireBack(el);
      el.querySelector('#zoomTo')?.addEventListener('click', () => ctx.atlas.fitBox(box));
    };
  }

  function region(key) {
    return async (el, back) => {
      const token = ctx.token, b = site.bio_keys[key], shown = b.regions.filter(x => x !== 'Antarctic Ocean');
      const names = shown.length ? shown : b.regions, n = ctx.regionCounts[key];
      const params = filterParams({ ...ctx.F, f: { ...ctx.F.f, cat: 2 }, regions: b.regions, bbox: null });
      el.innerHTML = `${backBtn(back)}<p class="eyebrow" style="color:${COL[2]}">Biodiversity region</p><h2 class="ph">${esc(names.join(' · '))}</h2>
        <div class="tiles"><div class="tile"><b>${fmt(n)}</b><span>biodiversity datasets name ${esc(orList(names))}${hasFilter(ctx.F) ? ' and match the search' : ''}; global ones are not counted</span></div></div>
        <a class="btn dark wide" href="${hash('search', params)}">List these datasets</a>
        <h3>By taxon group</h3><div id="rg"><p class="small muted">Loading…</p></div>
        <h3>Most relevant</h3><div id="rl"></div>`;
      wireBack(el);
      try {
        const res = await index.run({ q: ctx.F.q, f: { ...ctx.F.f, cat: 2 }, regions: b.regions });
        if (stale(token) || !el.querySelector('#rg')) return;
        const m = index.meta, gr = [...(res.facets.group || new Map()).entries()].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([k, v]) => ({ label: glabel(m.groups[k]), n: v }));
        el.querySelector('#rg').innerHTML = barChart(gr, { color: COL[2], total: res.total });
        bindTips(el);
        listInto(el.querySelector('#rl'), res.ids, 'None.');
      } catch (e) { el.querySelector('#rg').innerHTML = `<p class="small muted">The search index did not load (${esc(e.message)}).</p>`; }
    };
  }

  // A click opens its view on top of the overview, so that Back returns to the overview.
  function onClick(info) {
    ctx.panel.stack.length = Math.min(1, ctx.panel.stack.length);
    if (info.mode === 'regions') {
      const key = labels.key[info.cell];
      if (key >= 0) ctx.panel.show(region(key)); else { ctx.atlas.highlightBox(null); ctx.panel.draw(); }
      return;
    }
    if (info.hits.length) ctx.panel.show(info.hits.length === 1 ? details(info.hits[0]) : spot(info.hits));
    else ctx.panel.show(square(info));
  }
  return { overview, square, details, region, onClick };
}

const onOverview = ctx => ctx.panel.stack.length === 1 && ctx.panel.stack[0].overview;

// Entries that the search lists for an area: the geospatial entries whose footprint overlaps it (geoIds) and the
// biodiversity entries that share their DOI, among the results of the current search (ctx.resMask) if there is one.
function listCount(ctx, geoIds) {
  const seen = new Set(), rm = ctx.resMask;
  let n = 0;
  for (const g of geoIds) {
    if (!rm || rm[g]) n++;
    for (const b of ctx.fp.geo2bio.get(g) || []) if (!seen.has(b)) { seen.add(b); if (!rm || rm[b]) n++; }
  }
  return n;
}
const resMask = res => { if (!res) return null; const m = new Uint8Array(index.meta.n); for (const i of res.ids) m[i] = 1; return m; };

// Search state for a map: the index run, the mask of geospatial footprints and the counts per region.
async function applyFilter(ctx) {
  ctx.taxon = taxonOf(ctx.F, index.meta);
  if (!hasFilter(ctx.F)) { ctx.res = null; ctx.mask = null; ctx.resMask = null; }
  else {
    await index.init();
    ctx.res = await index.run({ q: ctx.F.q, f: ctx.F.f, regions: ctx.F.regions });
    ctx.mask = geoMask(ctx.fp, ctx.res.ids);
    ctx.resMask = resMask(ctx.res);
    ctx.taxon = taxonOf(ctx.F, index.meta);
  }
  ctx.regionCounts = regionCounts(ctx.site, ctx.res);
  ctx.atlas.setMask(ctx.mask);
  ctx.atlas.setRegionCounts(ctx.regionCounts);
  if (!ctx.taxon) { ctx.atlas.taxonKey = null; if (ctx.atlas.st.gbif) ctx.atlas.setGbif(true, null); }
}

const parseView = s => { const v = (s || '').split(',').map(Number); return v.length === 3 && v.every(Number.isFinite) && Math.abs(v[0]) <= 90 && v[2] >= 0 && v[2] <= 17 ? { lat: v[0], lon: v[1], z: v[2] } : {}; };

// ---------------------------------------------------------------- map page
async function mapView(params, ctl) {
  const token = viewToken;
  document.title = 'GeoBio Atlas: a world map of geospatial and biodiversity datasets';
  app.innerHTML = `<section class="mapapp"><div class="mapcol"><div id="atlas" class="atlas"><div class="veil">Loading the map…</div></div>
      <form class="msearch" id="mform" role="search"><label class="sr" for="mq">Search the datasets</label>
        <div class="qbox"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        <input id="mq" autocomplete="off" placeholder="Search datasets: birds, soil, coral reef…"><button class="btn accent sm" type="submit">Search</button></div>
        <div class="sug" id="sug" hidden></div><div class="fchips" id="fchips"></div></form></div>
    <aside class="mpanel" id="mpanel" aria-live="polite" aria-label="What is on the map"><p class="muted">Loading…</p></aside></section>
    <section class="nums" aria-label="The catalogues in numbers"><div class="wrap" id="nums"></div></section>
    <section class="wrap section browse" aria-labelledby="browseh"><h2 id="browseh">Browse the map by theme or taxon group</h2>
      <p class="muted">Each link filters the map to one theme of the geospatial catalogue or one taxon group of the biodiversity catalogue.</p>
      <div class="cols"><div><h3>Themes</h3><div class="chipset" id="thchips"></div></div><div><h3>Taxon groups</h3><div class="chipset" id="grchips"></div></div></div></section>`;
  let site, labels, meta, fp;
  try { [[site, labels, meta], fp] = await Promise.all([loadSite(), loadFootprints()]); }
  catch (e) { if (!stale(token)) app.querySelector('.veil').textContent = `The map data did not load (${e.message}).`; return; }
  if (stale(token)) return;
  const S = site.stats;
  app.querySelector('#nums').innerHTML = [[S.geo.entries, 'geospatial dataset entries'], [S.bio.entries, 'biodiversity dataset entries'], [meta.footprints, 'footprints on the map'],
    [site.series_items, `items inside ${fmt(S.geo.record_class.series)} geospatial series`], [S.geo.in_bio, 'geospatial entries also in the biodiversity catalogue']]
    .map(([n, l]) => `<div><b>${fmt(n)}</b><span>${esc(l)}</span></div>`).join('');
  app.querySelector('#thchips').innerHTML = site.themes.map((t, i) => `<a class="chip2" href="${hash('', { theme: i })}">${esc(cap(t))}<span>${fmt(S.geo.themes[t])}</span></a>`).join('');
  app.querySelector('#grchips').innerHTML = site.bio_groups.map((k, i) => `<a class="chip2 g" href="${hash('', { group: i })}">${esc(glabel(k))}<span>${fmt(S.bio.groups[k])}</span></a>`).join('');

  const ctx = { fp, site, labels, meta, token, F: readFilter(params), mask: null, res: null, regionCounts: site.bio_keys.map(b => b.n), taxon: null };
  ctx.panel = new Panel(app.querySelector('#mpanel'));
  const v = parseView(params.get('v'));
  let ex = null, moveTimer = 0;
  const writeUrl = () => {
    const vw = ctx.atlas.view(), p = filterParams({ ...ctx.F, bbox: null }, { v: `${vw.lat.toFixed(3)},${vw.lon.toFixed(3)},${vw.z}`, bm: ctx.atlas.st.base !== 'light' ? ctx.atlas.st.base : null, m: ctx.atlas.st.mode === 'regions' ? 'regions' : null });
    history.replaceState(null, '', hash('', p));
  };
  ctx.atlas = new Atlas(app.querySelector('#atlas'), {
    fp, labels, state: { view: v, base: params.get('bm') || 'light', mode: params.get('m') === 'regions' ? 'regions' : 'squares' },
    on: {
      click: info => ex.onClick(info),
      move: () => { clearTimeout(moveTimer); moveTimer = setTimeout(() => { if (stale(token)) return; writeUrl(); if (onOverview(ctx)) ctx.panel.draw(); }, 250); },
      change: () => { writeUrl(); if (onOverview(ctx)) ctx.panel.draw(); },
    },
  });
  ex = explorer(ctx);
  const showOverview = () => { const r = ex.overview(); r.overview = true; ctx.panel.show(r, false); };
  const chipsUi = () => {
    app.querySelector('#fchips').innerHTML = filterChips(ctx.F, index.meta).map(([label, p]) => `<a class="fchip" href="${hash('', p)}" title="Remove this filter">${esc(label)} <span aria-hidden="true">×</span></a>`).join('');
    app.querySelector('#mq').value = ctx.F.q;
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
  ctl.update = p => {
    ctx.F = readFilter(p);
    const nv = parseView(p.get('v')), mode = p.get('m') === 'regions' ? 'regions' : 'squares', base = p.get('bm') || 'light';
    if (nv.z !== undefined) ctx.atlas.map.setView([nv.lat, nv.lon], nv.z);
    if (mode !== ctx.atlas.st.mode) ctx.atlas.setMode(mode);
    if (base !== ctx.atlas.st.base) ctx.atlas.setBase(base);
    ctx.atlas.highlightBox(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    run();
  };
  ctl.destroy = () => ctx.atlas.destroy();
  if (!hasFilter(ctx.F)) index.init().catch(() => {});

  // Search box with suggestions: a free-text search, a taxon group or a theme, each filtering the map.
  const mq = app.querySelector('#mq'), sug = app.querySelector('#sug');
  const go = p => { sug.hidden = true; location.hash = hash('', p); };
  mq.addEventListener('input', () => {
    const q = mq.value.trim().toLowerCase();
    if (q.length < 2) { sug.hidden = true; return; }
    const items = [{ label: `All datasets with “${mq.value.trim()}”`, kind: 'Words in titles, keywords, themes, taxon groups and hosts', p: { q: mq.value.trim() } }];
    site.bio_groups.forEach((k, i) => { const l = glabel(k); if (l.toLowerCase().includes(q) || k.includes(q)) items.push({ label: l, kind: 'Taxon group, biodiversity catalogue', n: S.bio.groups[k], p: { group: i } }); });
    site.themes.forEach((t, i) => { if (t.includes(q)) items.push({ label: cap(t), kind: 'Theme, geospatial catalogue', n: S.geo.themes[t], p: { theme: i } }); });
    sug.innerHTML = items.slice(0, 7).map((it, k) => `<button type="button" data-k="${k}"><span><b>${esc(it.label)}</b><small>${esc(it.kind)}</small></span><span class="num">${it.n ? fmt(it.n) : ''}</span></button>`).join('');
    sug.hidden = false;
    sug.querySelectorAll('button').forEach(bt => bt.addEventListener('click', () => go(items[+bt.dataset.k].p)));
  });
  mq.addEventListener('keydown', e => { if (e.key === 'Escape') sug.hidden = true; });
  app.querySelector('#mform').addEventListener('submit', e => { e.preventDefault(); const q = mq.value.trim(); go(q ? { q } : {}); });
}

// ---------------------------------------------------------------- search page (list, map, dashboard)
async function searchView(p, ctl) {
  const token = viewToken, F = readFilter(p), tab = ['map', 'dashboard'].includes(p.get('tab')) ? p.get('tab') : 'list';
  document.title = 'Search the datasets · GeoBio Atlas';
  const tabs = [['list', 'List'], ['map', 'Map'], ['dashboard', 'Dashboard']];
  app.innerHTML = `<section class="sbar"><div class="wrap">
    <form class="qform" id="sform" role="search"><label class="sr" for="sq">Search the datasets</label><div class="qbox"><input id="sq" value="${esc(F.q)}" placeholder="Search titles, keywords, themes, taxon groups and hosts"><button class="btn accent" type="submit">Search</button></div></form>
    <div class="fchips" id="schips"></div>
    <h1 id="stitle">Searching…</h1><p class="muted" id="ssub"></p>
    <nav class="tabs" aria-label="Views of the results">${tabs.map(([k, l]) => `<a href="${hash('search', filterParams(F, { tab: k === 'list' ? null : k }))}"${k === tab ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav></div></section>
    <div class="wrap section split" style="padding-top:22px"><aside class="facets" id="facets" aria-label="Filters"></aside>
    <div class="results" id="results"><p class="muted">Loading the search index (about 2 MB the first time)…</p></div><aside class="side" id="side"></aside></div>`;
  app.querySelector('#sform').addEventListener('submit', e => { e.preventDefault(); location.hash = hash('search', filterParams({ ...F, q: app.querySelector('#sq').value.trim() }, { tab: tab === 'list' ? null : tab })); });
  let fp = null, inBox = null, res;
  try {
    if (F.bbox || tab === 'map') fp = await loadFootprints();
    if (F.bbox) {
      inBox = new Set();
      for (const id of entriesIn(fp, ...F.bbox)) { inBox.add(id); for (const b of fp.geo2bio.get(id) || []) inBox.add(b); }
    }
    res = await index.run({ q: F.q, f: F.f, inBox, regions: F.regions });
    // An area without search words lists the most local datasets first, as the map panel does.
    if (F.bbox && !F.q) {
      const area = i => { const g = i < GEO_N ? i : (fp.bio2geo.get(i) || [])[0], p = g === undefined ? -1 : fp.first[g]; return p >= 0 ? fp.area[p] : Infinity; };
      const key = new Map(res.ids.map(i => [i, area(i)]));
      res.ids.sort((a, b) => key.get(a) - key.get(b) || a - b);
      res.bySize = true;
    }
  } catch (e) { if (!stale(token)) app.querySelector('#results').innerHTML = `<p>The search index did not load (${esc(e.message)}).</p>`; return; }
  if (stale(token)) return;
  const m = index.meta, names = facetNames(m), keep = { tab: tab === 'list' ? null : tab };
  app.querySelector('#schips').innerHTML = filterChips(F, m).map(([label, pp]) => `<a class="fchip" href="${hash('search', { ...pp, ...keep })}" title="Remove this filter">${esc(label)} <span aria-hidden="true">×</span></a>`).join('');
  app.querySelector('#stitle').textContent = res.missing || res.empty ? 'No match' : hasFilter(F) || F.bbox ? `${fmt(res.total)} entries` : `All ${fmt(res.total)} entries`;
  app.querySelector('#ssub').textContent = res.empty ? 'The words are too common or too short to search.' : res.missing ? `No entry contains “${res.missing}”. Try a shorter or different word.`
    : [F.q ? 'Every word must appear in the title or in the themes, taxon groups, data types, realms, keywords (geospatial entries), host or repository, or regions of an entry; descriptions are not searched.' : '',
      F.bbox ? 'Area: geospatial entries whose footprint overlaps it, with any biodiversity entry that shares their DOI.' : '',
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
  const fakeCtx = { taxon: taxonOf(F, m) };

  if (tab === 'list') {
    out.innerHTML = res.total ? '<p class="shown" id="shown"></p><div id="cards"></div><button class="btn" type="button" id="more">Show 20 more</button>' : '<p>No datasets match. Remove a filter or change the words.</p>';
    let shown = 0;
    const more = async () => {
      const recs = await index.records(res.ids.slice(shown, shown + 20));
      if (stale(token)) return;
      shown += 20;
      out.querySelector('#cards').insertAdjacentHTML('beforeend', recs.map(card).join(''));
      out.querySelector('#shown').textContent = `Showing ${fmt(Math.min(shown, res.total))} of ${fmt(res.total)}, ${res.bySize ? 'smallest footprint first' : 'ranked by words in the title, then core set, citations and recency'}`;
      out.querySelector('#more').hidden = shown >= res.total;
    };
    if (res.total) { out.querySelector('#more').addEventListener('click', more); await more(); }
    if (!stale(token)) sidePanel(fakeCtx.taxon, side);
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
    out.innerHTML = !res.total ? '<p>No datasets match.</p>' : `<div class="dash">
      <div class="dcard wide"><h3>By catalogue</h3>${barChart([{ label: 'Geospatial', n: geoN, color: COL[1] }, { label: 'Biodiversity', n: bioN, color: COL[2] }].filter(t => t.n), { total: res.total })}</div>
      <div class="dcard wide"><h3>By publication year</h3>${yearChart(yearCols(by, before), COL[1])}<p class="small muted">${fmt(yrs.get(0) || 0)} entries give no year, or an implausible one.</p></div>
      ${geoN ? `<div class="dcard"><h3>Themes (geospatial)</h3>${chart('theme', COL[1])}</div><div class="dcard"><h3>Data types (geospatial)</h3>${chart('gtype', COL[1])}</div>` : ''}
      ${bioN ? `<div class="dcard"><h3>Taxon groups (biodiversity)</h3>${chart('group', COL[2])}</div><div class="dcard"><h3>Data types (biodiversity)</h3>${chart('btype', COL[2])}</div>` : ''}
      <div class="dcard"><h3>Regions named</h3>${chart('region', COL[2], 15)}</div>
      <div class="dcard"><h3>Licence</h3>${chart('lic', COL[1])}</div><div class="dcard"><h3>Access</h3>${chart('acc', COL[1])}</div></div>`;
    bindTips(out);
    return;
  }

  // map tab
  const [site, labels, meta] = await loadSite();
  if (stale(token)) return;
  out.innerHTML = `<div id="satlas" class="atlas tabmap"></div><p class="small muted" id="mnote"></p>`;
  side.innerHTML = '<div class="mpanel side-panel" id="spanel"></div>';
  const ctx = { fp, site, labels, meta, token, F, res, mask: geoMask(fp, res.ids), resMask: resMask(res), regionCounts: regionCounts(site, res), taxon: fakeCtx.taxon };
  ctx.panel = new Panel(side.querySelector('#spanel'));
  let ex = null, moveTimer = 0;
  ctx.atlas = new Atlas(out.querySelector('#satlas'), { fp, labels, state: { view: parseView(p.get('v')) }, on: {
    click: info => ex.onClick(info),
    move: () => { clearTimeout(moveTimer); moveTimer = setTimeout(() => { if (!stale(token) && onOverview(ctx)) ctx.panel.draw(); }, 250); },
    change: () => { if (onOverview(ctx)) ctx.panel.draw(); } } });
  ctl.destroy = () => ctx.atlas.destroy();
  ex = explorer(ctx);
  ctx.atlas.setMask(ctx.mask);
  ctx.atlas.setRegionCounts(ctx.regionCounts);
  if (F.bbox) ctx.atlas.fitBox(F.bbox, 14);
  let mapped = 0;
  for (const i of res.ids) if (i < GEO_N ? fp.first[i] >= 0 : (fp.bio2geo.get(i) || []).some(g => fp.first[g] >= 0)) mapped++;
  out.querySelector('#mnote').textContent = `${fmt(mapped)} of the ${fmt(res.total)} matching entries are on the map: geospatial entries with a footprint, and biodiversity entries placed through a geospatial entry with the same DOI. Biodiversity entries that only name a continent, sea or ocean appear in the biodiversity regions layer.`;
  const r = ex.overview(); r.overview = true; ctx.panel.show(r, false);
}

function card(r) {
  const chips = (r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel)).slice(0, 3).map(t => `<span class="chip${r.cat === 2 ? ' g' : ''}">${esc(t)}</span>`)
    .concat((r.cat === 1 ? r.types.map(cap) : r.types.filter(t => t !== 'unclassified').map(tlabel)).slice(0, 2).map(t => `<span class="chip${r.cat === 2 ? ' g' : ''}">${esc(t)}</span>`))
    .concat(r.regions.slice(0, 3).map(t => `<span class="chip">${esc(t)}</span>`)).join('');
  const first = (r.creators || '').split(';')[0].trim(), more = (r.creators || '').includes(';') || / et al\.$/.test(r.creators || '');
  const meta = [r.cat === 1 ? 'Geospatial' : 'Biodiversity', first ? first + (more && !/ et al\.$/.test(first) ? ' et al.' : '') : '', r.year, r.host].filter(Boolean).map(esc).join(' · ');
  const issue = r.issue ? `<p class="issue">Known issue: ${esc(r.issue)}</p>` : '';
  return `<article class="card"><h3><a href="#/dataset/${r.id}">${esc(r.title)}</a></h3><p class="meta">${meta}</p><div class="chips">${chips}</div>${issue}
    <div class="foot"><span>${esc(r.lic)}</span><span>${esc(cap(r.acc))}</span>${r.cit ? `<span>${fmt(r.cit)} citations reported by ${esc(r.citSource)}</span>` : ''}<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">Open at source ↗</a></div></article>`;
}

async function sidePanel(name, el) {
  const token = viewToken;
  if (!el) return;
  if (!name) { el.innerHTML = '<div class="panel small"><h2>Species records</h2><p class="muted" style="margin:0">Search a group of organisms (such as birds or beetles) or a scientific name (such as Apis mellifera) to see live counts from GBIF and iNaturalist.</p></div>'; return; }
  el.innerHTML = `<div class="panel"><h2>Species records for ${esc(name)}</h2><p class="muted small">Asking GBIF and iNaturalist…</p></div>`;
  try {
    const t = await live.taxon(name);
    if (stale(token)) return;
    if (!t) { el.innerHTML = `<div class="panel small"><p class="muted" style="margin:0">GBIF has no exact name match for “${esc(name)}”.</p></div>`; return; }
    el.innerHTML = `<div class="panel"><h2>Species records for ${esc(t.name)}</h2><p class="small muted" style="margin:0 0 10px">${esc(cap(String(t.rank || '').toLowerCase()))}, GBIF taxon key ${t.key}${t.inat ? `, iNaturalist taxon ${t.inat.id}` : ''}</p>
      <div class="tiles"><div class="tile"><b>${fmt(t.gbif)}</b><span>occurrence records in GBIF</span></div>${t.inat && t.inat.rg !== null ? `<div class="tile"><b>${fmt(t.inat.rg)}</b><span>research-grade observations on iNaturalist</span></div>` : ''}</div>
      <p class="small muted">Live counts. Research-grade iNaturalist observations with an open licence are also shared with GBIF, so the two overlap.</p>
      <div class="links"><a class="pill" href="https://www.gbif.org/occurrence/search?taxon_key=${t.key}" target="_blank" rel="noopener">Search in GBIF ↗</a>${t.inat ? `<a class="pill" href="https://www.inaturalist.org/observations?taxon_id=${t.inat.id}" target="_blank" rel="noopener">Search in iNaturalist ↗</a>` : ''}</div>
      <h3>Download with a citable DOI in R</h3><pre class="code">library(rgbif)\n# needs a GBIF account: GBIF_USER, GBIF_PWD and GBIF_EMAIL in .Renviron\nocc_download(pred("taxonKey", ${t.key}), format = "SIMPLE_CSV",\n             checklistKey = "d7dddbf4-2cf0-4f39-9b2a-bb099caae36c")  # GBIF Backbone, as the key</pre></div>`;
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
  const G = site.stats.geo, B = site.stats.bio;
  const tiles = list => `<div class="dtiles">${list.map(([n, l]) => `<div><b>${fmt(n)}</b><span>${esc(l)}</span></div>`).join('')}</div>`;
  const chart = (obj, color, label = cap, n = 50, total = 0, href = null) => barChart(topItems(obj, label, n, href), { color, total });
  const searchHref = (k, names) => v => { const i = names.indexOf(v); return i >= 0 ? hash('search', { [k]: i }) : null; };
  app.innerHTML = `<section class="pagehead"><div class="wrap"><h1>Dashboard</h1><p class="lead">What the two catalogues hold, by theme, taxon group, data type, year, licence, access and source. Counts come from the releases; an entry can carry several themes, groups or types.</p></div></section>
  <section class="wrap section"><h2 class="dh"><i style="background:${COL[1]}"></i>Geospatial catalogue, release 1.0.0</h2>
    ${tiles([[G.entries, 'entries'], [meta.footprints, 'footprints on the map'], [G.extent.global || 0, 'global entries'], [site.series_items, 'items inside series entries'], [G.core, 'entries in the core set']])}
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
    </div></section>
  <section class="band"><div class="wrap section"><h2 class="dh"><i style="background:${COL[2]}"></i>Biodiversity catalogue, release 1.0.1</h2>
    ${tiles([[B.entries, 'entries'], [B.with_region, 'entries that name a region'], [B.global, 'global entries'], [meta.bio_with_drawn_twin, 'entries with a footprint through a shared DOI'], [B.core, 'entries in the core set']])}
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
  const geoIds = fp ? (r.cat === 1 ? [r.i] : fp.bio2geo.get(r.i) || []) : [];
  const boxes = fp ? geoIds.map(g => footprint(fp, g)).filter(Boolean) : [], box = boxes[0] || null;
  const twins = fp ? (r.cat === 1 ? (fp.geo2bio.get(r.i) || []).map(b => 'BDC-' + String(b - GEO_N).padStart(6, '0')) : geoIds.map(g => 'GDC' + String(g).padStart(7, '0'))) : [];
  const sim = r.title.split(/\s+/).filter(w => w.length > 4).slice(0, 3).join(' ');
  const labels = r.cat === 1 ? r.tags.map(cap) : r.tags.map(glabel), types = r.cat === 1 ? r.types.map(cap) : r.types.map(tlabel);
  const rows = [['Entry', `${r.id} in the ${r.cat === 1 ? 'geospatial catalogue, release 1.0.0' : 'biodiversity catalogue, release 1.0.1'}`],
    ['Link', `<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">${esc(r.doi ? 'doi:' + r.doi : r.url)}</a>`], ['Creators', esc(r.creators || 'not stated')],
    [r.cat === 1 ? 'Host and year' : 'Repository and year', esc([r.host || 'host not stated', r.year && r.odd ? r.year + ' (implausible year, as published)' : r.year].filter(Boolean).join(', '))],
    ['Record class', esc(r.cls)], [r.cat === 1 ? 'Themes' : 'Taxon groups', esc(labels.join(', ') || 'none assigned')], ['Data types', esc(types.join(', ') || 'none assigned')],
    ...(r.cat === 1 ? [['Resolution', esc(r.res)], ['Period covered', esc(r.period || 'not stated')], ['Bounding box', r.placeholder ? 'W 0, S 0, E 0, N 0 in the source record (a placeholder; not on the map)' : r.bbox ? esc(`W ${r.bbox[0]}, S ${r.bbox[1]}, E ${r.bbox[2]}, N ${r.bbox[3]}`) : 'none']] : [['Realm', esc((r.realms || []).join(', ') || 'not stated')]]),
    ['Extent and regions', esc([r.ext, r.regions.join(', ')].filter(Boolean).join(' · '))], ['Licence and access', esc(`${r.lic} · ${r.acc}`)], [`Citations (${r.citSource}, at harvest)`, fmt(r.cit)],
    ...(twins.length ? [['Also listed as', twins.slice(0, 20).map(t => `<a href="#/dataset/${t}">${t}</a>`).join(', ') + (twins.length > 20 ? ` and ${fmt(twins.length - 20)} more` : '')]] : []), ...(r.issue ? [['Known issue', `<strong class="warn">${esc(r.issue)}</strong>`]] : [])];
  const rcode = r.cat === 1 ? `library(geodatacat)\ngd_download()   # once: the full release\nx <- gd_catalogue()\nx[x$entry_id == "${r.id}", ]`
    : `library(biodatacat)\nbd_download()   # once: the full release\nx <- bd_catalogue()\nx[x$entry_id == "${r.id}", ]`;
  app.innerHTML = `<div class="wrap section" style="padding-top:22px"><nav aria-label="Breadcrumb" class="small muted crumb"><a href="#/search">Search</a> › ${esc(r.id)}</nav>
    <div class="split" style="gap:32px"><div class="main" style="flex-basis:600px">
      <p class="eyebrow" style="color:${COL[r.cat]}">${r.cat === 1 ? 'Geospatial dataset' : 'Biodiversity dataset'}${labels.length ? ' · ' + esc(labels.slice(0, 3).join(', ')) : ''}</p>
      <h1 class="dtitle">${esc(r.title)}</h1>
      <p class="muted">${esc([r.creators, r.year, r.host].filter(Boolean).join(' · '))}</p>
      <div class="btnrow"><a class="btn accent" href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">Open the dataset${r.host ? ' at ' + esc(r.host) : ''} ↗</a>
        <button class="btn" type="button" id="citeBtn">Cite this dataset</button>${box ? `<a class="btn" href="${hash('', { v: `${((box[1] + box[3]) / 2).toFixed(3)},${(((box[0] + (box[0] > box[2] ? box[2] + 360 : box[2])) / 2 + 540) % 360 - 180).toFixed(3)},8` })}">Show on the main map</a>` : ''}${sim ? `<a class="btn" href="${hash('search', { q: sim })}">Similar datasets</a>` : ''}</div>
      <div class="live" id="citeBox" hidden></div>
      <h2>Description</h2><div id="desc"><p class="muted">${r.doi ? 'Asking DataCite…' : 'The catalogue record has no description; open the dataset for details.'}</p></div>
      <h2>Catalogue record</h2><table class="t"><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`).join('')}</tbody></table>
      <h2>Find it again in R</h2><pre class="code">${esc(rcode)}</pre></div>
    <aside class="dside"><div class="panel"><h2>Where the metadata place it</h2><div id="mini" class="mini"></div><p class="small muted" id="whereNote"></p></div>
      <div class="panel" id="dcPanel"><h2>From DataCite, live</h2><p class="small muted" style="margin:0">${r.doi ? 'Loading…' : 'This entry has no DOI.'}</p></div></aside></div></div>`;
  let citation = `${r.creators ? r.creators + ' ' : ''}(${r.year && !r.odd ? r.year : 'n.d.'}). ${r.title}.${r.host ? ' ' + r.host + '.' : ''} ${r.url}`;
  app.querySelector('#citeBtn').addEventListener('click', () => { const b = app.querySelector('#citeBox'); b.hidden = !b.hidden; b.textContent = citation; });
  const mini = miniMap(app.querySelector('#mini'), boxes.slice(0, 50));
  ctl.destroy = () => { mini.stop(); mini.remove(); };
  // A box that the source gives but the map leaves out is known to be wrong; DataCite holds the same coordinates.
  const notDrawn = r.cat === 1 && !!r.bbox && !r.placeholder && r.ext !== 'global' && !box;
  const wrong = r.issue && /swapped|wrong sign|far from/.test(r.issue) ? ' The box is known to be wrong; see the known issue.' : '';
  app.querySelector('#whereNote').textContent = r.placeholder ? 'The source record gives (0, 0, 0, 0) as its box, a placeholder, so the entry is not on the map.'
    : box && box[0] === box[2] && box[1] === box[3] ? 'The red circle marks the point given by the source.' + wrong
    : box ? (r.cat === 2 ? `The red outline${boxes.length > 1 ? 's are the bounding boxes' : ' is the bounding box'} of the same dataset in the geospatial catalogue.` : 'The red outline is the bounding box given by the source.') + wrong
    : r.cat === 2 ? (r.regions.length ? `The record names ${r.regions.join(', ')} but gives no coordinates.` : 'The record names no continent or ocean.') : r.ext === 'global' ? 'A global dataset.' : r.bbox ? 'The box is not drawn because it is known to be wrong; see the known issue.' : 'The record gives no bounding box.';
  if (!r.doi) return;
  try {
    const a = await live.datacite(r.doi);
    if (stale(token)) return;
    const desc = (a.descriptions || []).find(d => d.description)?.description || '';
    app.querySelector('#desc').innerHTML = desc ? `<p class="desc">${esc(desc.replace(/<[^>]+>/g, '').slice(0, 1500))}${desc.length > 1500 ? '…' : ''}</p>` : '<p class="muted">DataCite has no description for this DOI.</p>';
    const cr = (a.creators || []).map(c => c.name).filter(Boolean);
    if (cr.length) citation = `${cr.slice(0, 10).join('; ')}${cr.length > 10 ? ' et al.' : ''} (${a.publicationYear}). ${(a.titles || [])[0]?.title || r.title}${a.version ? ' (Version ' + a.version + ')' : ''}. ${a.publisher?.name || a.publisher || ''}. https://doi.org/${r.doi}`;
    const subj = (a.subjects || []).map(s => s.subject).filter(Boolean).slice(0, 14);
    const extra = (a.geoLocations || []).map(gl => {
      const pt = gl.geoLocationPoint, bx = gl.geoLocationBox;
      if (pt && Number.isFinite(+pt.pointLongitude) && Number.isFinite(+pt.pointLatitude)) return [+pt.pointLongitude, +pt.pointLatitude, +pt.pointLongitude, +pt.pointLatitude];
      if (bx && [bx.westBoundLongitude, bx.southBoundLatitude, bx.eastBoundLongitude, bx.northBoundLatitude].every(v => Number.isFinite(+v))) return [+bx.westBoundLongitude, +bx.southBoundLatitude, +bx.eastBoundLongitude, +bx.northBoundLatitude];
      return null;
    }).filter(x => x && Math.abs(x[1]) <= 90 && Math.abs(x[3]) <= 90);
    app.querySelector('#dcPanel').innerHTML = `<h2>From DataCite, live</h2>
      <div class="tiles"><div class="tile"><b>${fmt(a.citationCount)}</b><span>citations</span></div><div class="tile"><b>${fmt(a.viewCount)}</b><span>views</span></div></div>
      <p class="small" style="margin:0 0 6px">${esc([a.types?.resourceTypeGeneral, a.publicationYear, a.publisher?.name || a.publisher].filter(Boolean).join(' · '))}</p>
      ${subj.length ? `<div class="chips">${subj.map(s => `<span class="chip">${esc(s)}</span>`).join('')}</div>` : ''}
      ${extra.length ? `<p class="small muted" style="margin:6px 0 0">${extra.length} geographic location${extra.length > 1 ? 's' : ''} in the DataCite record${notDrawn ? ', not drawn because they hold the known error of the box' : ', drawn as dashed outlines on the map'}.</p>` : ''}`;
    if (extra.length && !notDrawn) mini.addBoxes(extra);
  } catch (e) {
    if (stale(token)) return;
    const why = /HTTP 404/.test(e.message) ? 'DataCite has no record of this DOI; it may be registered with another agency, such as Crossref.' : 'DataCite did not answer.';
    app.querySelector('#desc').innerHTML = `<p class="muted">${why} Open the dataset for its description.</p>`;
    app.querySelector('#dcPanel').innerHTML = `<h2>From DataCite, live</h2><p class="small muted" style="margin:0">${why}</p>`;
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
  const S = site.stats;
  const values = {
    geo_entries: S.geo.entries, bio_entries: S.bio.entries, all_entries: S.geo.entries + S.bio.entries, footprints: meta.footprints, points: meta.points,
    in_bio: S.geo.in_bio, bio_with_twin: meta.bio_with_twin, bio_with_drawn_twin: meta.bio_with_drawn_twin, geo_global: meta.left_out.global_entries,
    geo_no_box: meta.left_out.no_box, placeholder: meta.left_out.placeholder_boxes, wrong_box: meta.left_out.wrong_box, wide_crossing: meta.left_out.wide_crossing_box,
    geo_left_out: meta.left_out.total, corner: meta.left_out.corner_points, line: meta.left_out.antimeridian_lines, bio_with_region: S.bio.with_region,
    bio_global: S.bio.global, bio_no_region: S.bio.no_region, series_items: site.series_items, pathogens: site.pathogens.n, pathogens_no_term: site.pathogens.no_term,
  };
  app.querySelectorAll('[data-stat]').forEach(el => { const v = values[el.dataset.stat]; if (v !== undefined) el.textContent = fmt(v); });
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
