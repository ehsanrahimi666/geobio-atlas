// Datasets outside the two catalogues, found live in Zenodo and DataCite. Both services answer browsers without a key.
// Zenodo: records of type dataset, software, video, or image other than figures of papers (InvenioRDM resource type
// ids). DataCite: datasets and images, without GBIF occurrence downloads and without Zenodo records (listed from Zenodo
// itself).
const ZEN = 'https://zenodo.org/api/records';
const DC = 'https://api.datacite.org/dois';
const ZEN_TYPES = 'metadata.resource_type.id:(dataset OR software OR video OR image-photo OR image-plot OR image-drawing OR image-diagram OR image-other)';
const DC_EXCLUDE = 'AND NOT titles.title:"Occurrence Download" AND NOT client_id:cern.zenodo';

const num = v => (v === '' || v === null || v === undefined ? NaN : +v);
// Several plain words must all be found; a query with quotes or operators is passed as it is.
const allWords = q => (/["():]|\b(AND|OR|NOT)\b/.test(q) ? q : q.trim().split(/\s+/).join(' AND '));

// Points and boxes of a DataCite or Zenodo record: [[w, s, e, n], ...] (a point has w = e and s = n).
function dcPlaces(geo) {
  const out = [];
  for (const g of geo || []) {
    const p = g.geoLocationPoint, b = g.geoLocationBox;
    if (p && Number.isFinite(num(p.pointLongitude)) && Number.isFinite(num(p.pointLatitude))) out.push([+p.pointLongitude, +p.pointLatitude, +p.pointLongitude, +p.pointLatitude]);
    if (b && ['westBoundLongitude', 'southBoundLatitude', 'eastBoundLongitude', 'northBoundLatitude'].every(k => Number.isFinite(num(b[k]))))
      out.push([+b.westBoundLongitude, +b.southBoundLatitude, +b.eastBoundLongitude, +b.northBoundLatitude]);
  }
  // keep values on the globe and boxes that are not the whole world
  return out.filter(([w, s, e, n]) => Math.abs(s) <= 90 && Math.abs(n) <= 90 && Math.abs(w) <= 180 && Math.abs(e) <= 180 && !(e - w >= 359 && n - s >= 170));
}

// Zenodo returns at most 25 records per request to visitors without an account.
export async function zenodo(q, { size = 20, page = 1, signal } = {}) {
  const r = await fetch(`${ZEN}?q=${encodeURIComponent(`(${allWords(q)}) AND ${ZEN_TYPES}`)}&size=${Math.min(25, size)}&page=${page}&sort=bestmatch`, { signal });
  if (!r.ok) throw new Error(`Zenodo answered ${r.status}`);
  const j = await r.json();
  return {
    total: j.hits?.total ?? 0,
    link: `https://zenodo.org/search?q=${encodeURIComponent(q)}`,
    items: (j.hits?.hits || []).map(h => {
      const m = h.metadata || {};
      const locs = Array.isArray(m.locations) ? m.locations : m.locations?.features || [];
      const places = locs.map(l => (l.geometry?.coordinates ? [l.geometry.coordinates[0], l.geometry.coordinates[1]] : [num(l.lon), num(l.lat)]))
        .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90).map(([x, y]) => [x, y, x, y]);
      return { source: 'Zenodo', title: m.title || '(no title)', year: (m.publication_date || '').slice(0, 4), type: m.resource_type?.title || '',
        doi: h.doi || m.doi || '', url: h.links?.self_html || h.links?.html || (h.doi ? `https://doi.org/${h.doi}` : ''),
        who: (m.creators || []).slice(0, 3).map(c => c.name).join('; '), places, placeNames: locs.map(l => l.place).filter(Boolean) };
    }),
  };
}

export async function datacite(q, { size = 20, page = 1, signal } = {}) {
  const u = `${DC}?query=${encodeURIComponent(`(${allWords(q)}) ${DC_EXCLUDE}`)}&resource-type-id=dataset,image&page[size]=${size}&page[number]=${page}`
    + '&fields[dois]=titles,publicationYear,publisher,types,url,doi,geoLocations,creators&disable-facets=true';   // facets make DataCite answer 20 times slower
  const r = await fetch(u, { signal });
  if (!r.ok) throw new Error(`DataCite answered ${r.status}`);
  const j = await r.json();
  return {
    total: j.meta?.total ?? 0,
    link: `https://commons.datacite.org/?query=${encodeURIComponent(q)}`,
    items: (j.data || []).map(x => {
      const a = x.attributes || {};
      return { source: 'DataCite', title: a.titles?.[0]?.title || '(no title)', year: String(a.publicationYear || ''), type: a.types?.resourceTypeGeneral || '',
        doi: a.doi || '', url: a.doi ? `https://doi.org/${a.doi}` : a.url || '', who: (a.creators || []).slice(0, 3).map(c => c.name).join('; '),
        publisher: typeof a.publisher === 'string' ? a.publisher : a.publisher?.name || '',
        places: dcPlaces(a.geoLocations), placeNames: (a.geoLocations || []).map(g => g.geoLocationPlace).filter(Boolean) };
    }),
  };
}

// Both sources at once, each given 40 seconds; a source that fails gives { error }.
export async function liveDatasets(q, opts = {}) {
  const limit = () => { const c = new AbortController(); setTimeout(() => c.abort(), 40000); return c.signal; };
  const [z, d] = await Promise.allSettled([zenodo(q, { ...opts, signal: limit() }), datacite(q, { ...opts, signal: limit() })]);
  return { zenodo: z.status === 'fulfilled' ? z.value : { error: z.reason?.message || 'failed', items: [], total: 0 },
    datacite: d.status === 'fulfilled' ? d.value : { error: d.reason?.message || 'failed', items: [], total: 0 } };
}

// HTML of a result list.
export function liveList(res, esc, fmt) {
  const one = (name, r) => {
    if (!r || r.skip) return '';
    if (r.error) return `<p class="small muted">${name} did not answer (${esc(r.error)}).</p>`;
    if (!r.total) return `<p class="small muted">${name}: no record found.</p>`;
    return `<h4 class="lhead">${name} <span class="muted">${fmt(r.total)} record${r.total === 1 ? '' : 's'}${r.total > r.items.length ? `, ${r.items.length} best matches shown` : ''}</span></h4>
      <ul class="llist">${r.items.map(it => `<li><a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a>
        <span class="small muted">${[it.year, it.type, it.publisher, it.who].filter(Boolean).map(esc).join(' · ')}${it.places.length ? ' · <b>has coordinates</b>' : ''}${it.placeNames.length ? ` · ${esc(it.placeNames.slice(0, 2).join('; '))}` : ''}</span></li>`).join('')}</ul>
      <p><a class="pill" href="${esc(r.link)}" target="_blank" rel="noopener">All results in ${name} ↗</a></p>`;
  };
  return one('Zenodo', res.zenodo) + one('DataCite', res.datacite);
}

// Both sources with "show more" buttons, page by page; got holds the records loaded so far (for downloads).
export function livePager(el, q, { esc, fmt, zenSize = 25, dcSize = 25 } = {}) {
  const got = { zenodo: [], datacite: [], totals: {} };
  el.innerHTML = '<div class="outside" data-s="zenodo"><p class="small muted">Asking Zenodo…</p></div><div class="outside" data-s="datacite"><p class="small muted">Asking DataCite…</p></div>';
  const block = (which, fn, size) => {
    const box = el.querySelector(`[data-s=${which}]`), name = which === 'zenodo' ? 'Zenodo' : 'DataCite';
    let page = 1;
    const more = async () => {
      const c = new AbortController(), t = setTimeout(() => c.abort(), 40000);
      try {
        const r = await fn(q, { size, page, signal: c.signal });
        got[which].push(...r.items); got.totals[which] = r.total;
        box.innerHTML = liveList({ zenodo: which === 'zenodo' ? { ...r, items: got.zenodo } : { skip: true }, datacite: which === 'datacite' ? { ...r, items: got.datacite } : { skip: true } }, esc, fmt);
        if (got[which].length < r.total && r.items.length) {
          box.insertAdjacentHTML('beforeend', `<button class="btn sm" type="button">Show ${size} more from ${name}</button>`);
          box.querySelector('button.btn').addEventListener('click', () => { page++; more(); });
        }
      } catch (e) {
        box.insertAdjacentHTML('beforeend', `<p class="small muted">${name} did not answer (${esc(e.name === 'AbortError' ? 'no answer in time' : e.message)}).</p>`);
      } finally { clearTimeout(t); }
    };
    return more();
  };
  const done = Promise.all([block('zenodo', zenodo, zenSize), block('datacite', datacite, dcSize)]);
  return { got, done };
}
