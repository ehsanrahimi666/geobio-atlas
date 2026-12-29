// Suggestions while typing in a search box: words and phrases of titles (with the number of titles that hold
// them), themes, taxon groups and data types, places that entries name, and species names from GBIF.
import { getGz, esc, fmt } from './core.js?v=ba8c7c8315';
import { loadPlaces } from './places.js?v=ba8c7c8315';
import { species } from './live.js?v=ba8c7c8315';

const fold = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
let termsP = null;
function loadTerms() {
  if (!termsP) termsP = getGz('data/search/suggest.json.gz', true).then(list => {
    const alpha = list.map(([t, n, shown]) => [t, n, shown || t]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return { alpha };
  });
  return termsP;
}

// Terms that start with q (alphabetical range found by binary search), most frequent first.
function prefixTerms(alpha, q, n) {
  let lo = 0, hi = alpha.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (alpha[m][0] < q) lo = m + 1; else hi = m; }
  const out = [];
  for (let k = lo; k < alpha.length && alpha[k][0].startsWith(q) && out.length < 4000; k++) out.push(alpha[k]);
  return out.sort((a, b) => b[1] - a[1]).slice(0, n);
}

// items: [{ group, label, sub, n, pick }]; facets: [{ group, label, sub, n, test(q), pick }]
export async function suggestions(q, facets = []) {
  const f = fold(q.trim());
  if (f.length < 2) return [];
  const [T, P] = await Promise.all([loadTerms().catch(() => null), loadPlaces().catch(() => null)]);
  const out = [];
  // map layers and base maps first, then words of titles, then the other facets
  for (const x of facets) if (x.first && x.test(f)) out.push(x);
  if (T) for (const [t, n, shown] of prefixTerms(T.alpha, f, 6)) out.push({ group: 'Words in titles', label: shown, n, sub: `${fmt(n)} title${n === 1 ? '' : 's'}`, pick: { q: shown } });
  for (const x of facets) if (!x.first && x.test(f)) out.push(x);
  if (P) {
    const hits = [];
    for (const r of P.rows) {
      if (!r.located && !r.named) continue;
      const nm = fold(r.name);
      if (nm.startsWith(f) || nm.includes(' ' + f)) hits.push(r);
    }
    hits.sort((a, b) => (fold(b.name).startsWith(f) - fold(a.name).startsWith(f)) || (b.located - a.located));
    for (const r of hits.slice(0, 5)) out.push({ group: 'Places', label: r.name, n: r.located, sub: `${r.kind === 'physical' ? 'landform or region' : r.kind === 'marine' ? 'sea or bay' : r.kind === 'state' ? 'state or province' : r.kind} · ${fmt(r.located)} entries`, pick: { place: r.key } });
  }
  return out;
}

export async function speciesSuggestions(q) {
  if (q.trim().length < 3) return [];
  const res = await species.suggest(q.trim()).catch(() => []);
  return (res || []).filter(s => ['SPECIES', 'GENUS', 'FAMILY', 'ORDER', 'CLASS', 'SUBSPECIES'].includes(s.rank)).slice(0, 5)
    .map(s => ({ group: 'Species and other taxa (GBIF)', label: s.canonicalName || s.scientificName, sub: [String(s.rank || '').toLowerCase(), s.kingdom, s.family].filter(Boolean).join(' · '), pick: { q: s.canonicalName || s.scientificName, taxon: s.key } }));
}

// Attach suggestions to an input: a list under it, arrows to move, Enter to choose, Escape to close.
export function attachSuggest(input, box, { facets = () => [], onPick }) {
  let items = [], active = -1, seq = 0, timer = 0;
  const render = () => {
    if (!items.length) { box.hidden = true; return; }
    let last = '';
    box.innerHTML = items.map((it, k) => {
      const head = it.group !== last ? `<p class="sgh">${esc(it.group)}</p>` : '';
      last = it.group;
      return `${head}<button type="button" role="option" data-k="${k}" class="${k === active ? 'on' : ''}"><span><b>${esc(it.label)}</b><small>${esc(it.sub || '')}</small></span></button>`;
    }).join('');
    box.hidden = false;
    box.querySelectorAll('button').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); choose(+b.dataset.k); }));
  };
  const choose = k => { const it = items[k]; if (!it) return; box.hidden = true; onPick(it.pick, it); };
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value, my = ++seq;
    timer = setTimeout(async () => {
      const base = await suggestions(q, facets());
      if (my !== seq) return;
      items = base; active = -1; render();
      const sp = await speciesSuggestions(q);
      if (my !== seq || !sp.length) return;
      items = [...base, ...sp]; render();
    }, 140);
  });
  input.addEventListener('keydown', e => {
    if (box.hidden || !items.length) { if (e.key === 'Escape') box.hidden = true; return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; render(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') box.hidden = true;
  });
  input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
}
