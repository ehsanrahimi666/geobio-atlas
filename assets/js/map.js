// GeoBio Atlas map: Leaflet in plate carrée (EPSG:4326) over GBIF base map tiles. Dataset squares, footprints and
// biodiversity regions are drawn in canvas tiles; GBIF occurrences can be added as a live tile layer.
import { binSize, capSide, drawSide, FP_ZOOM, pxPerDeg, countBins, binAt, binBox } from './fp.js?v=21c4f8a134';

const L = globalThis.L;
const DPR = Math.min(2, window.devicePixelRatio || 1);
const RX = DPR > 1.4 ? 2 : 1;

export const BASEMAPS = [['light', 'Light', 'gbif-geyser-en'], ['streets', 'Streets', 'osm-bright-en'], ['natural', 'Atlas', 'gbif-natural-en'], ['dark', 'Dark', 'gbif-tuatara-en']];
const BASE_ATTR = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, © <a href="https://openmaptiles.org/">OpenMapTiles</a>, tiles <a href="https://tile.gbif.org/ui/">GBIF</a>';
const GBIF_ATTR = 'Occurrences <a href="https://www.gbif.org/">GBIF.org</a>';

// Dataset squares: one orange hue, six classes (checked for steady lightness steps and contrast on the light base map).
// Fewer datasets are drawn more transparent, so that the base map shows through and dense areas stand out.
export const SQ = { breaks: [1, 6, 26, 101, 501, 2501], colors: ['#f39044', '#e07404', '#c45e00', '#a54c00', '#843d00', '#642f00'],
  alpha: [0.45, 0.58, 0.7, 0.8, 0.88, 0.94], labels: ['1–5', '6–25', '26–100', '101–500', '501–2,500', 'more than 2,500'] };
// Biodiversity regions: one green hue, six classes with breaks taken from the counts on show.
export const RG_COLORS = ['#61ba77', '#44a35e', '#2f8b4b', '#23723b', '#1c5a2e', '#154222'];
const FP_INK = '#0b3945', SEL = '#d7263d';

const classOf = (v, breaks) => { let k = -1; for (let i = 0; i < breaks.length; i++) if (v >= breaks[i]) k = i; return k; };
const wrapLon = lon => ((((lon + 180) % 360) + 360) % 360) - 180;
const fmt = n => Number(n || 0).toLocaleString('en-US');

export function baseLayer(key) {
  const style = (BASEMAPS.find(b => b[0] === key) || BASEMAPS[0])[2];
  return L.tileLayer(`https://tile.gbif.org/4326/omt/{z}/{x}/{y}@${RX}x.png?style=${style}`,
    { tileSize: 512, zoomOffset: -1, minNativeZoom: 1, maxNativeZoom: 17, maxZoom: 17, attribution: BASE_ATTR });
}

export function newMap(el, { center = [20, 10], zoom = 1.5, minZoom = 0, interactive = true } = {}) {
  const map = L.map(el, {
    crs: L.CRS.EPSG4326, center, zoom, minZoom, maxZoom: 17, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 110,
    worldCopyJump: true, maxBounds: [[-90, -720], [90, 720]], maxBoundsViscosity: 1, zoomControl: false,
    dragging: interactive, scrollWheelZoom: interactive, doubleClickZoom: interactive, touchZoom: interactive, keyboard: interactive,
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com/">Leaflet</a>');
  return map;
}

// Tiles of a canvas layer are drawn by a function of (canvas context, tile geometry). refresh() draws the tiles on
// show again in place, which avoids GridLayer.redraw (it can ask for tiles at a fractional zoom) and flicker.
const CanvasLayer = L.GridLayer.extend({
  initialize(paint, options) { this._paint = paint; L.GridLayer.prototype.initialize.call(this, options); },
  _paintTile(cv, c) {
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.scale(DPR, DPR);
    if (!Number.isInteger(c.z)) return;
    const span = 180 / 2 ** c.z;
    this._paint(ctx, { z: c.z, span, lon0: -180 + c.x * span, lat0: 90 - c.y * span, k: 256 / span });
  },
  createTile(c) {
    const cv = L.DomUtil.create('canvas', 'leaflet-tile'), s = this.getTileSize();
    cv.width = s.x * DPR; cv.height = s.y * DPR;
    this._paintTile(cv, c);
    return cv;
  },
  refresh() {
    for (const t of Object.values(this._tiles || {})) this._paintTile(t.el, this._wrapCoords(t.coords));
  },
});

export class Atlas {
  // fp: footprints (fp.js); labels: data/map/labels.json; on: { click(info), move(view), change(state) }
  constructor(el, { fp, labels, state = {}, on = {} }) {
    this.fp = fp; this.labels = labels; this.on = on;
    this.st = { base: 'light', mode: 'squares', fp: true, cap: true, gbif: false, ...state };
    this.mask = null; this.regionCounts = null; this.regionBreaks = null; this.taxonKey = null;
    el.innerHTML = `<div class="amap"></div>
      <button class="mtoggle" type="button" aria-expanded="false">Layers</button>
      <div class="mctl" role="group" aria-label="Map layers">
        <div class="seg sm" role="group" aria-label="What the colours show"><button type="button" data-mode="squares">Datasets</button><button type="button" data-mode="regions">Biodiversity regions</button></div>
        <label class="msel">Base map <select data-k="base">${BASEMAPS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>
        <label class="mchk"><input type="checkbox" data-k="fp"> Footprints from zoom ${FP_ZOOM}</label>
        <label class="mchk"><input type="checkbox" data-k="cap"> Leave large footprints out of the squares</label>
        <label class="mchk"><input type="checkbox" data-k="gbif"> GBIF occurrences (live)</label>
      </div>
      <div class="mleg" aria-live="polite"></div>`;
    this.el = el;
    const v = state.view || {};
    // Without a saved view, the whole width of the world fits the map (at zoom 0 the world is 512 pixels wide).
    const fit = Math.max(0, Math.floor(Math.log2(Math.max(320, el.clientWidth) / 512) * 4) / 4);
    this.map = newMap(el.querySelector('.amap'), { center: [v.lat ?? 15, v.lon ?? 10], zoom: v.z ?? fit });
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    L.control.scale({ position: 'bottomright', imperial: false, maxWidth: 110 }).addTo(this.map);
    this.base = baseLayer(this.st.base).addTo(this.map);
    this.data = new CanvasLayer((ctx, t) => this.drawTile(ctx, t), { tileSize: 256, maxZoom: 17, updateWhenZooming: false, keepBuffer: 1, opacity: this.st.mode === 'regions' ? 0.7 : 1 }).addTo(this.map);
    this.hl = L.layerGroup().addTo(this.map);
    this.gbifLayer = null;
    this.bindControls();
    this.map.on('click', e => this.click(e));
    this.map.on('moveend', () => { this.legend(); this.on.move?.(this.view()); });
    this.legend();
    if (this.st.gbif) this.setGbif(true);
  }

  bindControls() {
    const c = this.el.querySelector('.mctl');
    c.querySelector('select').value = this.st.base;
    c.querySelectorAll('input[type=checkbox]').forEach(x => { x.checked = !!this.st[x.dataset.k]; });
    c.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === this.st.mode)));
    c.querySelector('select').addEventListener('change', e => this.setBase(e.target.value));
    c.querySelectorAll('input[type=checkbox]').forEach(x => x.addEventListener('change', () => {
      const k = x.dataset.k;
      if (k === 'gbif') this.setGbif(x.checked);
      else { this.st[k] = x.checked; this.data.refresh(); this.legend(); }
      this.on.change?.(this.st);
    }));
    c.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => this.setMode(b.dataset.mode)));
    const tg = this.el.querySelector('.mtoggle');
    tg.addEventListener('click', () => { const open = c.classList.toggle('open'); tg.setAttribute('aria-expanded', String(open)); });
  }

  setBase(k) {
    this.st.base = k;
    this.map.removeLayer(this.base);
    this.base = baseLayer(k).addTo(this.map);
    this.base.bringToBack();
    this.el.querySelector('.mctl select').value = k;
    this.on.change?.(this.st);
  }

  setMode(m) {
    this.st.mode = m;
    this.data.setOpacity(m === 'regions' ? 0.7 : 1);
    this.el.querySelectorAll('.mctl .seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    this.data.refresh(); this.legend(); this.on.change?.(this.st);
  }

  setMask(mask) { this.mask = mask; this.data.refresh(); this.legend(); }

  // counts: biodiversity entries per region key (labels.keys); classes are log steps between the smallest and
  // largest count above zero.
  setRegionCounts(counts) {
    this.regionCounts = counts;
    const pos = counts.filter(n => n > 0);
    if (!pos.length) { this.regionBreaks = null; } else {
      const lo = Math.log(Math.min(...pos)), hi = Math.log(Math.max(...pos)), br = [];
      for (let k = 0; k < 6; k++) br.push(Math.max(1, Math.round(Math.exp(lo + (hi - lo) * k / 6))));
      this.regionBreaks = [...new Set(br)];
    }
    if (this.st.mode === 'regions') { this.data.refresh(); this.legend(); }
  }

  setGbif(on, taxonKey = this.taxonKey) {
    this.st.gbif = on; this.taxonKey = taxonKey;
    if (this.gbifLayer) { this.map.removeLayer(this.gbifLayer); this.gbifLayer = null; }
    if (on) {
      const tk = taxonKey ? `&taxonKey=${taxonKey}` : '';
      this.gbifLayer = L.tileLayer(`https://api.gbif.org/v2/map/occurrence/density/{z}/{x}/{y}@${RX}x.png?srs=EPSG:4326&style=purpleYellow.point${tk}`,
        { tileSize: 512, zoomOffset: -1, minNativeZoom: 1, maxNativeZoom: 17, maxZoom: 17, opacity: 0.8, attribution: GBIF_ATTR }).addTo(this.map);
    }
    const box = this.el.querySelector('.mctl input[data-k=gbif]');
    if (box) box.checked = on;
    this.legend();
  }

  tileZoom() { return Math.max(0, Math.min(17, Math.round(this.map.getZoom()))); }

  view() {
    const b = this.map.getBounds(), c = this.map.getCenter();
    return { w: b.getWest(), s: Math.max(-90, b.getSouth()), e: b.getEast(), n: Math.min(90, b.getNorth()), lat: c.lat, lon: wrapLon(c.lng), z: this.map.getZoom(), tz: this.tileZoom() };
  }

  drawTile(ctx, t) {
    const { z, span, lon0, lat0, k } = t, fp = this.fp;
    if (this.st.mode === 'regions') this.drawRegions(ctx, t);
    else {
      const b = binSize(z), ncol = Math.round(360 / b), nrow = Math.round(180 / b), e = 1e-9;
      const i0 = Math.max(0, Math.floor((lon0 + 180) / b + e)), i1 = Math.min(ncol - 1, Math.ceil((lon0 + span + 180) / b - e) - 1);
      const j0 = Math.max(0, Math.floor((90 - lat0) / b + e)), j1 = Math.min(nrow - 1, Math.ceil((90 - lat0 + span) / b - e) - 1);
      if (i1 >= i0 && j1 >= j0) {
        const counts = countBins(fp, i0, i1, j0, j1, b, this.mask, this.st.cap ? capSide(z) : Infinity), ni = i1 - i0 + 1;
        const sz = b * k, gap = sz >= 7 ? 1 : 0, dim = z >= FP_ZOOM && this.st.fp ? 0.75 : 1;
        for (let r = 0; r <= j1 - j0; r++) for (let c = 0; c < ni; c++) {
          const v = counts[r * ni + c];
          if (!v) continue;
          const cl = classOf(v, SQ.breaks);
          ctx.globalAlpha = SQ.alpha[cl] * dim;
          ctx.fillStyle = SQ.colors[cl];
          ctx.fillRect((-180 + (i0 + c) * b - lon0) * k, (lat0 - (90 - (j0 + r) * b)) * k, sz - gap, sz - gap);
        }
        ctx.globalAlpha = 1;
      }
    }
    if (!this.st.fp || z < FP_ZOOM) return;
    const ds = drawSide(z), pad = 8 / k, pts = [];
    ctx.lineWidth = 1.25; ctx.strokeStyle = FP_INK; ctx.fillStyle = 'rgba(11,57,69,0.07)';
    for (const p of fp.index.search(lon0 - pad, lat0 - span - pad, lon0 + span + pad, lat0 + pad)) {
      if ((this.mask && !this.mask[fp.ent[p]]) || fp.side[p] > ds) continue;
      const x = (fp.x0[p] - lon0) * k, y = (lat0 - fp.y1[p]) * k, w = (fp.x1[p] - fp.x0[p]) * k, h = (fp.y1[p] - fp.y0[p]) * k;
      if (w < 3 && h < 3) { pts.push([x + w / 2, y + h / 2]); continue; }
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
    }
    ctx.fillStyle = FP_INK; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
    for (const [x, y] of pts) { ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
  }

  drawRegions(ctx, { span, lon0, lat0, k }) {
    const lab = this.labels, br = this.regionBreaks, counts = this.regionCounts;
    if (!counts || !br) return;
    const res = lab.res, i0 = Math.max(0, Math.floor((lon0 + 180) / res)), i1 = Math.min(lab.nc - 1, Math.ceil((lon0 + span + 180) / res) - 1);
    const j0 = Math.max(0, Math.floor((90 - lat0) / res)), j1 = Math.min(lab.nr - 1, Math.ceil((90 - lat0 + span) / res) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const key = lab.key[j * lab.nc + i];
      if (key < 0 || !counts[key]) continue;
      ctx.fillStyle = RG_COLORS[Math.max(0, classOf(counts[key], br))];
      ctx.fillRect((-180 + i * res - lon0) * k, (lat0 - (90 - j * res)) * k, res * k + 0.6, res * k + 0.6);
    }
  }

  // Footprints drawn one by one near the pointer: points within 7 px; boxes when the pointer is near their outline
  // or inside a box under 30 px across. Smallest first.
  hitTest(lon, lat) {
    const fp = this.fp, z = this.tileZoom(), k = pxPerDeg(this.map.getZoom()), tol = 7 / k, ds = drawSide(z), out = new Map();
    // Near the antimeridian, footprints on the other side are tested at the pointer moved by 360 degrees.
    const at = [lon, ...(lon - tol < -180 ? [lon + 360] : []), ...(lon + tol > 180 ? [lon - 360] : [])];
    for (const X of at) for (const p of fp.index.search(X - tol, lat - tol, X + tol, lat + tol)) {
      const id = fp.ent[p];
      if ((this.mask && !this.mask[id]) || fp.side[p] > ds) continue;
      const w = (fp.x1[p] - fp.x0[p]) * k, h = (fp.y1[p] - fp.y0[p]) * k;
      const dx = Math.max(fp.x0[p] - X, 0, X - fp.x1[p]) * k, dy = Math.max(fp.y0[p] - lat, 0, lat - fp.y1[p]) * k;
      let hit;
      if (w < 3 && h < 3) hit = Math.hypot(((fp.x0[p] + fp.x1[p]) / 2 - X) * k, ((fp.y0[p] + fp.y1[p]) / 2 - lat) * k) <= 7;
      else if (dx || dy) hit = Math.max(dx, dy) <= 5;
      else hit = Math.max(w, h) < 30 || Math.min(X - fp.x0[p], fp.x1[p] - X, lat - fp.y0[p], fp.y1[p] - lat) * k <= 5;
      if (hit) out.set(id, fp.area[p]);
    }
    return [...out.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(x => x[0]);
  }

  click(e) {
    const lon = wrapLon(e.latlng.lng), lat = Math.max(-90, Math.min(90, e.latlng.lat)), z = this.tileZoom();
    const hits = this.st.fp && z >= FP_ZOOM ? this.hitTest(lon, lat) : [];
    const b = binSize(z), { i, j } = binAt(lon, lat, b);
    const r = this.labels.res, cell = Math.min(this.labels.nr - 1, Math.floor((90 - lat) / r)) * this.labels.nc + Math.min(this.labels.nc - 1, Math.floor((lon + 180) / r));
    this.on.click?.({ lon, lat, z, hits, mode: this.st.mode, bin: { i, j, b, box: binBox(i, j, b) }, cell });
  }

  highlightBox(box, color = SEL) {
    this.hl.clearLayers();
    if (!box) return;
    const [w, s, e, n] = box;
    if (w === e && s === n) { L.circleMarker([s, w], { radius: 9, color, weight: 3, fill: false, interactive: false }).addTo(this.hl); return; }
    L.rectangle([[s, w], [n, w > e ? e + 360 : e]], { color, weight: 2.5, fill: false, interactive: false }).addTo(this.hl);
  }

  fitBox([w, s, e, n], maxZoom = 12) {
    const ee = w > e ? e + 360 : e, pad = Math.max(ee - w, n - s) === 0 ? 0.05 : 0;
    this.map.fitBounds([[s - pad, w - pad], [n + pad, ee + pad]], { maxZoom, padding: [40, 40] });
  }

  legend() {
    const box = this.el.querySelector('.mleg');
    if (!box) return;
    const z = this.tileZoom(), b = binSize(z), cap = capSide(z);
    const deg = v => (v >= 1 ? `${fmt(v)}°` : `${+v.toPrecision(2)}°`);
    const km = v => { const x = v * 111.32; return x >= 10 ? `${fmt(Math.round(x))} km` : x >= 1 ? `${x.toFixed(1)} km` : `${Math.round(x * 1000)} m`; };
    let html;
    if (this.st.mode === 'regions') {
      const br = this.regionBreaks;
      html = `<strong>Biodiversity datasets per region</strong>${br ? br.map((v, i) => `<span><i style="background:${RG_COLORS[i]}"></i>${fmt(v)}${i + 1 < br.length ? '–' + fmt(br[i + 1] - 1) : ' or more'}</span>`).join('') : '<span>none</span>'}
        <small>A region (continent, sea or ocean) takes one colour: the records name regions, not coordinates.</small>`;
    } else {
      html = `<strong>Datasets per ${deg(b)} square</strong>${SQ.labels.map((l, i) => `<span><i style="background:${SQ.colors[i]};opacity:${SQ.alpha[i]}"></i>${l}</span>`).join('')}
        <small>A square counts the datasets whose footprint overlaps it${this.st.cap ? `, among footprints up to about ${km(cap)} across; larger ones are listed when you click` : ', whatever their size'}.${z < FP_ZOOM && this.st.fp ? ` Zoom in to level ${FP_ZOOM} to see each footprint.` : ''}</small>`;
    }
    if (this.st.gbif) html += `<small><i class="gb"></i>GBIF occurrences${this.taxonKey ? ' of the searched group' : ''}, live: purple few, yellow many.</small>`;
    box.innerHTML = html;
  }

  invalidate() { this.map.invalidateSize(); }
  destroy() { this.map.stop(); this.map.remove(); }
}

// Small map of the footprints of one entry (dataset page). addBoxes() draws further boxes or points (dashed) and fits
// the view; a box that crosses the antimeridian is drawn as one piece east of 180 degrees.
export function miniMap(el, boxes = []) {
  const map = newMap(el, { center: [20, 0], zoom: 0.5 });
  L.control.zoom({ position: 'topright' }).addTo(map);
  baseLayer('streets').addTo(map);
  const g = L.featureGroup().addTo(map);
  const add = ([w, s, e, n], color, dash) => {
    if (w === e && s === n) L.circleMarker([s, w], { radius: 7, color, weight: 2.5, fillOpacity: 0.35, dashArray: dash }).addTo(g);
    else L.rectangle([[s, w], [n, w > e ? e + 360 : e]], { color, weight: 2, fillOpacity: 0.12, dashArray: dash }).addTo(g);
  };
  const fit = () => {
    if (!g.getLayers().length) return;
    const bb = g.getBounds(), small = bb.getNorth() - bb.getSouth() < 0.02 && bb.getEast() - bb.getWest() < 0.02;
    map.fitBounds(bb.pad(small ? 2 : 0.4), { maxZoom: 11, animate: false });
  };
  boxes.forEach(b => add(b, SEL));
  fit();
  map.addBoxes = list => { list.forEach(x => add(x, '#0b3945', '5 4')); fit(); };
  return map;
}
