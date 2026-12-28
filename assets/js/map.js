// GeoBio Atlas map: Natural Earth countries in the Equal Earth projection (SVG) over a 2-degree grid
// drawn on a canvas. Drag to pan when zoomed, click or use the arrow keys to select a cell.
import { getJSON, fmt } from './core.js?v=a72284f49e';

export const GEO_PAL = ['#eef8c4', '#c7e9b4', '#7fcdbb', '#41b6c4', '#1d91c0', '#225ea8', '#0c2c84'];
export const BIO_PAL = ['#f7fcb9', '#d9f0a3', '#addd8e', '#78c679', '#41ab5d', '#238443', '#005a32'];

// The grid and its parts; grid_base.json lists the part files that the build wrote.
export async function loadGrid() {
  const [w, gb] = await Promise.all(['world110', 'grid_base'].map(n => getJSON(`data/map/${n}.json`)));
  const [theme, small] = await Promise.all(['theme', 'small'].map(k => Promise.all(gb.parts[k].map(n => getJSON(`data/map/${n}.json`)))));
  return { w, g: Object.assign(gb, { theme: theme.flat(), tsmall: small.flat() }) };
}

// Class breaks: quantiles of the cells with data (up to seven classes of about equal size; fewer when many cells
// share a value), or logarithmic steps for the few region values. Each legend entry reports its number of cells.
export function classes(values, kind) {
  let max = 0;
  for (const v of values) if (v > max) max = v;
  const br = [], nz = kind === 'quantile' ? values.filter(v => v > 0).sort((a, b) => a - b) : [];
  for (let i = 1; i < 7; i++) {
    const b = kind === 'quantile' ? nz[Math.floor(i * nz.length / 7)] : Math.max(1, Math.round(Math.pow(max, i / 7)));
    if (b > 1 && (!br.length || b > br[br.length - 1])) br.push(b);
  }
  const idx = i => (br.length ? Math.round(i * 6 / br.length) : 6);
  const which = v => { let i = 0; while (i < br.length && v >= br[i]) i++; return i; };
  const cls = v => idx(which(v));
  const cells = new Array(br.length + 1).fill(0);
  for (const v of values) if (v > 0) cells[which(v)]++;
  const legend = [0, ...br].map((lo, i) => {
    const from = i === 0 ? 1 : lo, to = i < br.length ? br[i] - 1 : max;
    return { i: idx(i), cells: cells[i], text: from >= to ? fmt(from) : `${fmt(from)}–${fmt(to)}` };
  }).filter(l => l.cells > 0);
  return { cls, legend, max };
}

export class WorldMap {
  constructor(el, data, { onSelect, label = 'World map. Click a place, or use the arrow keys to move the selected cell.' } = {}) {
    Object.assign(this, { el, onSelect, k: 1, x: 0, y: 0, sel: null, w: data.w, g: data.g });
    el.classList.add('map');
    el.tabIndex = 0;
    el.setAttribute('aria-label', label);
    el.innerHTML = `<svg viewBox="0 0 1000 487" aria-hidden="true"><g><path class="sphere" fill="#d6e6ea"></path>
      <path class="grat" fill="none" stroke="#bcd3d9" stroke-width="0.5" vector-effect="non-scaling-stroke"></path></g></svg>
      <canvas></canvas>
      <svg viewBox="0 0 1000 487" aria-hidden="true"><g><path class="land" fill="none" stroke="#0f4c5c" stroke-opacity="0.55"
      stroke-width="0.6" vector-effect="non-scaling-stroke"></path><path class="rim" fill="none" stroke="#0f4c5c" stroke-opacity="0.5"
      vector-effect="non-scaling-stroke"></path><path class="sel" fill="rgba(255,255,255,0.15)" stroke="#c0391f" stroke-width="2.5"
      vector-effect="non-scaling-stroke"></path></g></svg>
      <div class="zoom"><button type="button" data-z="in" aria-label="Zoom in">+</button>
      <button type="button" data-z="out" aria-label="Zoom out">−</button>
      <button type="button" data-z="reset" aria-label="Show the whole world">⌂</button></div>
      <p class="attrib">Base map: Natural Earth · Equal Earth projection</p>`;
    const [s1, s2] = el.querySelectorAll('svg');
    this.groups = [s1.firstElementChild, s2.firstElementChild];
    this.cv = el.querySelector('canvas');
    this.selPath = el.querySelector('.sel');
    s1.querySelector('.sphere').setAttribute('d', this.w.sphere);
    s1.querySelector('.grat').setAttribute('d', this.w.graticule);
    s2.querySelector('.rim').setAttribute('d', this.w.sphere);
    s2.querySelector('.land').setAttribute('d', this.w.countries.map(c => c.d).join(''));
    this.proj = window.d3.geoEqualEarth().scale(this.w.scale).translate(this.w.translate);
    const g = this.g, n1 = g.nc + 1;
    this.P = new Float32Array((g.nr + 1) * n1 * 2);
    for (let r = 0; r <= g.nr; r++) for (let c = 0; c <= g.nc; c++) {
      const q = this.proj([-180 + c * g.res, 90 - r * g.res]);
      this.P[(r * n1 + c) * 2] = q[0]; this.P[(r * n1 + c) * 2 + 1] = q[1];
    }
    el.querySelector('.zoom').addEventListener('click', e => {
      const z = e.target.closest('button')?.dataset.z;
      if (z === 'in') this.zoom(1.6); else if (z === 'out') this.zoom(1 / 1.6); else if (z === 'reset') this.view(1, 0, 0);
    });
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('.zoom')) return;
      this.drag = { x0: e.clientX, y0: e.clientY, x: this.x, y: this.y, moved: false };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      const d = this.drag; if (!d) return;
      if (Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) > 4) d.moved = true;
      const s = el.clientWidth / 1000;
      if (d.moved && this.k > 1) this.view(this.k, d.x + (e.clientX - d.x0) / s, d.y + (e.clientY - d.y0) / s);
    });
    el.addEventListener('pointerup', e => { const d = this.drag; this.drag = null; if (d && !d.moved) this.pick(e); });
    el.addEventListener('dblclick', () => this.zoom(1.6));
    el.addEventListener('keydown', e => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -g.nc, ArrowDown: g.nc }[e.key];
      if (step && this.sel !== null) { e.preventDefault(); this.select(Math.min(g.nc * g.nr - 1, Math.max(0, this.sel + step)), true); }
      if (e.key === '+' || e.key === '=') this.zoom(1.6);
      if (e.key === '-') this.zoom(1 / 1.6);
    });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(el);
  }

  setLayer(values, palette, kind) {
    this.values = values; this.pal = palette; this.scale = classes(values, kind);
    this.draw();
    return this.scale.legend.map(l => ({ color: palette[l.i], text: l.text, cells: l.cells }));
  }

  view(k, x, y) {
    this.k = k;
    this.x = Math.min(0, Math.max(1000 * (1 - k), x));
    this.y = Math.min(0, Math.max(487 * (1 - k), y));
    for (const gr of this.groups) gr.setAttribute('transform', `translate(${this.x},${this.y}) scale(${this.k})`);
    this.el.style.cursor = k > 1 ? 'grab' : 'crosshair';
    this.draw();
  }

  zoom(f) {
    const nk = Math.min(8, Math.max(1, this.k * f));
    this.view(nk, 500 - (500 - this.x) * nk / this.k, 243.5 - (243.5 - this.y) * nk / this.k);
  }

  draw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const cv = this.cv, W = cv.clientWidth, H = cv.clientHeight;
      if (!W || !H || !this.values) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1), g = this.g, P = this.P, n1 = g.nc + 1, s = W / 1000;
      if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      const ctx = cv.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.setTransform(dpr * s * this.k, 0, 0, dpr * s * this.k, dpr * s * this.x, dpr * s * this.y);
      const paths = this.pal.map(() => new Path2D());
      for (let r = 0; r < g.nr; r++) for (let c = 0; c < g.nc; c++) {
        const v = this.values[r * g.nc + c]; if (!v) continue;
        const a = (r * n1 + c) * 2, b = a + 2, d = a + n1 * 2, e = d + 2, p = paths[this.scale.cls(v)];
        p.moveTo(P[a], P[a + 1]); p.lineTo(P[b], P[b + 1]); p.lineTo(P[e], P[e + 1]); p.lineTo(P[d], P[d + 1]); p.closePath();
      }
      paths.forEach((p, i) => { ctx.fillStyle = this.pal[i]; ctx.fill(p); ctx.strokeStyle = this.pal[i]; ctx.lineWidth = 0.5 / this.k; ctx.stroke(p); });
    });
  }

  pick(e) {
    const rect = this.el.getBoundingClientRect(), s = rect.width / 1000;
    const u = ((e.clientX - rect.left) / s - this.x) / this.k, v = ((e.clientY - rect.top) / s - this.y) / this.k;
    const ll = this.proj.invert([u, v]);
    if (!ll || !isFinite(ll[0]) || !isFinite(ll[1]) || Math.abs(ll[0]) > 180 || Math.abs(ll[1]) > 90) return;
    const back = this.proj(ll);
    if (!back || Math.hypot(back[0] - u, back[1] - v) > 1) return;
    const g = this.g;
    this.select(Math.min(g.nr - 1, Math.floor((90 - ll[1]) / g.res)) * g.nc + Math.min(g.nc - 1, Math.floor((ll[0] + 180) / g.res)), true);
  }

  select(cell, fromUser = false) {
    this.sel = cell;
    const g = this.g, n1 = g.nc + 1, r = Math.floor(cell / g.nc), c = cell % g.nc, P = this.P;
    const a = (r * n1 + c) * 2, b = a + 2, d = a + n1 * 2, e = d + 2;
    this.selPath.setAttribute('d', `M${P[a]},${P[a + 1]}L${P[b]},${P[b + 1]}L${P[e]},${P[e + 1]}L${P[d]},${P[d + 1]}Z`);
    if (fromUser && this.onSelect) this.onSelect(cell);
  }

  // Centre the view on a cell at a given zoom (used by the phone layout).
  focus(cell, k) {
    const g = this.g, r = Math.floor(cell / g.nc), c = cell % g.nc;
    const q = this.proj([-180 + (c + 0.5) * g.res, 90 - (r + 0.5) * g.res]);
    this.view(k, 500 - q[0] * k, 243.5 - q[1] * k);
  }
}
