// GeoBio Atlas map: Leaflet in plate carrée (EPSG:4326) over GBIF base map tiles. Dataset squares, footprints and
// biodiversity regions are drawn in canvas tiles; places that entries name are circles with counts; GBIF occurrences
// are a live tile layer; a species' botanical areas (WCVP) can be shaded.
import { binSize, capSide, drawSide, FP_ZOOM, pxPerDeg, countBins, binAt, binBox } from './fp.js?v=ba8c7c8315';
import { loadPlaces, loadEcoGrid, placeTile, BIOMES } from './places.js?v=ba8c7c8315';

const DRAW_HINT = 'Click to add corners; double-click, or click the first corner, to finish. Esc cancels.';
const L = globalThis.L;
const DPR = Math.min(2, window.devicePixelRatio || 1);
const RX = DPR > 1.4 ? 2 : 1;

// Base maps, all in plate carrée: GBIF's vector styles; EOX Maps (terrain, OpenStreetMap, Sentinel-2 cloudless, Blue
// and Black Marble) on the WGS84 tile grid, which matches Leaflet's EPSG:4326 zoom levels; NASA GIBS through WMS.
const EOX = 'https://tiles.maps.eox.at/wmts/1.0.0', GIBS = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';
const A_OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>', A_EOX = 'rendering © <a href="https://maps.eox.at/">EOX</a>';
const BASE_ATTR = `${A_OSM}, © <a href="https://openmaptiles.org/">OpenMapTiles</a>, tiles <a href="https://tile.gbif.org/ui/">GBIF</a>`;
const A_GIBS = 'via <a href="https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api">NASA GIBS</a>';
export const BASEMAPS = [
  { key: 'light', label: 'Light', group: 'Maps', gbif: 'gbif-geyser-en' },
  { key: 'streets', label: 'Streets', group: 'Maps', gbif: 'osm-bright-en' },
  { key: 'natural', label: 'Atlas', group: 'Maps', gbif: 'gbif-natural-en' },
  { key: 'dark', label: 'Dark', group: 'Maps', gbif: 'gbif-tuatara-en' },
  { key: 'osm', label: 'OpenStreetMap', group: 'Maps', eox: 'osm', ext: 'jpg', max: 17, attr: `OpenStreetMap ${A_OSM}, ${A_EOX}` },
  { key: 'topo', label: 'Topography', group: 'Terrain', eox: 'terrain', ext: 'jpg', max: 17, attr: `Terrain: ${A_OSM}, SRTM (NASA), GTOPO30 (USGS), GlobCover (ESA), ${A_EOX}` },
  { key: 'terrainlight', label: 'Terrain, light', group: 'Terrain', eox: 'terrain-light', ext: 'jpg', max: 17, attr: `Terrain light: ${A_OSM}, Natural Earth, ASTER GDEM (METI and NASA), GTOPO30 (USGS), GEBCO, ${A_EOX}` },
  { key: 'hillshade', label: 'Hillshade', group: 'Terrain', wms: 'ASTER_GDEM_Greyscale_Shaded_Relief', fmt: 'image/jpeg', attr: `Hillshade from ASTER GDEM (METI and NASA) ${A_GIBS}` },
  { key: 'relief', label: 'Relief and ocean depth', group: 'Terrain', wms: 'BlueMarble_ShadedRelief_Bathymetry', fmt: 'image/jpeg', attr: `Blue Marble shaded relief and bathymetry, NASA Earth Observatory, ${A_GIBS}` },
  { key: 'satellite', label: 'Satellite (Sentinel-2, 2024)', group: 'Imagery', eox: 's2cloudless-2024', ext: 'jpg', max: 17, attr: '<a href="https://s2maps.eu">Sentinel-2 cloudless 2024</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024), CC BY-NC-SA 4.0' },
  { key: 'bluemarble', label: 'Blue Marble', group: 'Imagery', eox: 'bluemarble', ext: 'jpg', max: 9, attr: `Blue Marble © NASA Earth Observatory, ${A_EOX}` },
  { key: 'night', label: 'Night lights (Black Marble)', group: 'Imagery', eox: 'blackmarble', ext: 'jpg', max: 9, attr: `Black Marble © NASA Earth Observatory, ${A_EOX}` },
  { key: 'modis', label: 'Recent MODIS image', group: 'Imagery', wms: 'MODIS_Terra_CorrectedReflectance_TrueColor', fmt: 'image/jpeg', recent: true, attr: `MODIS Terra corrected reflectance, NASA, ${A_GIBS}` },
];
const DARK_BASES = new Set(['dark', 'satellite', 'bluemarble', 'night', 'modis', 'relief']);
const GBIF_ATTR = 'Occurrences <a href="https://www.gbif.org/">GBIF.org</a>';

// Dataset squares: one orange hue, six classes (checked for steady lightness steps and contrast on the light base map).
// Fewer datasets are drawn more transparent, so that the base map shows through and dense areas stand out.
export const SQ = { breaks: [1, 6, 26, 101, 501, 2501], colors: ['#f39044', '#e07404', '#c45e00', '#a54c00', '#843d00', '#642f00'],
  alpha: [0.62, 0.7, 0.78, 0.85, 0.9, 0.95], labels: ['1–5', '6–25', '26–100', '101–500', '501–2,500', 'more than 2,500'] };
// Regions named: one green hue, six classes with breaks taken from the counts on show.
export const RG_COLORS = ['#61ba77', '#44a35e', '#2f8b4b', '#23723b', '#1c5a2e', '#154222'];
const FP_INK = '#0b3945', SEL = '#d7263d';
// Botanical areas of a plant species: native (green), introduced (orange), extinct there (grey).
export const RANGE = { native: '#2f8b4b', introduced: '#e07404', extinct: '#7d8a8f' };
// Live records from Zenodo and DataCite (outside the catalogue) and a drawn area.
const LIVE_INK = '#6a3d9a', AREA_INK = '#d7263d';
// Smallest zoom at which places of each kind get a circle.
const PLACE_ZOOM = { country: 0, marine: 2, physical: 2, ecoregion: 3, state: 3.5 };
// All GBIF records are drawn from this zoom on (they would cover the whole world view); a searched taxon at any zoom.
const GBIF_ZOOM = 5;
const compactN = v => (v >= 1e5 ? `${Math.round(v / 1e3)}K` : v >= 1e4 ? `${+(v / 1e3).toFixed(1)}K` : String(v));

const classOf = (v, breaks) => { let k = -1; for (let i = 0; i < breaks.length; i++) if (v >= breaks[i]) k = i; return k; };
const wrapLon = lon => ((((lon + 180) % 360) + 360) % 360) - 180;
const fmt = n => Number(n || 0).toLocaleString('en-US');
const esc2 = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function baseLayer(key) {
  const b = BASEMAPS.find(x => x.key === key) || BASEMAPS[0];
  if (b.eox) return L.tileLayer(`${EOX}/${b.eox}/default/WGS84/{z}/{y}/{x}.${b.ext}`, { tileSize: 256, maxNativeZoom: b.max, maxZoom: 17, attribution: b.attr, zIndex: 1 });
  if (b.wms) {
    // the most recent daily MODIS image is from yesterday or the day before, depending on the hour (UTC)
    const time = b.recent ? new Date(Date.now() - 36 * 3600e3).toISOString().slice(0, 10) : undefined;
    return L.tileLayer.wms(GIBS, { layers: b.wms, format: b.fmt, version: '1.3.0', crs: L.CRS.EPSG4326, tileSize: 512, attribution: b.attr, zIndex: 1, ...(time ? { time } : {}) });
  }
  return L.tileLayer(`https://tile.gbif.org/4326/omt/{z}/{x}/{y}@${RX}x.png?style=${b.gbif}`,
    { tileSize: 512, zoomOffset: -1, minNativeZoom: 1, maxNativeZoom: 17, maxZoom: 17, attribution: BASE_ATTR, zIndex: 1 });
}
// Overlays on any base map: place names and borders (EOX), rivers and lakes (EOX).
function overlayLayer(kind, dark) {
  const id = kind === 'labels' ? (dark ? 'overlay' : 'overlay_bright') : 'hydrography';
  return L.tileLayer(`${EOX}/${id}/default/WGS84/{z}/{y}/{x}.png`, { tileSize: 256, maxNativeZoom: 17, maxZoom: 17, zIndex: 6, attribution: kind === 'labels' ? `Labels: ${A_OSM}, Natural Earth, ${A_EOX}` : `Hydrography: ${A_OSM}, ${A_EOX}` });
}

export function newMap(el, { center = [20, 10], zoom = 1.5, minZoom = 0, interactive = true } = {}) {
  const map = L.map(el, {
    crs: L.CRS.EPSG4326, center, zoom, minZoom, maxZoom: 17, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 110,
    worldCopyJump: true, maxBounds: [[-90, -720], [90, 720]], maxBoundsViscosity: 1, zoomControl: false,
    dragging: interactive, scrollWheelZoom: interactive, doubleClickZoom: interactive, touchZoom: interactive, keyboard: interactive,
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com/">Leaflet</a> | <a href="#/about">Credits</a>');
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
    this.st = { base: 'light', mode: 'squares', sq: true, fp: true, cap: true, gbif: true, places: true, labels: false, rivers: false, bio: false, ...state };
    this.ecoGrid = null; this.live = null; this.drawing = null;
    this.placeRows = null; this.placeCounts = null; this.rangeInfo = null;
    this.mask = null; this.regionCounts = null; this.regionBreaks = null; this.taxonKey = null;
    el.innerHTML = `<div class="amap"></div>
      <button class="mtoggle" type="button" aria-expanded="false">Layers</button>
      <div class="mctl" role="group" aria-label="Map layers">
        <div class="seg sm" role="group" aria-label="What the colours show"><button type="button" data-mode="squares">Datasets</button><button type="button" data-mode="regions">Regions named</button></div>
        <label class="msel">Base map <select data-k="base">${['Maps', 'Terrain', 'Imagery'].map(g => `<optgroup label="${g}">${BASEMAPS.filter(b => b.group === g).map(b => `<option value="${b.key}">${b.label}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label class="mchk"><input type="checkbox" data-k="sq"> Dataset squares (orange)</label>
        <label class="mchk"><input type="checkbox" data-k="places"> Places named by datasets without coordinates (circles)</label>
        <label class="mchk"><input type="checkbox" data-k="fp"> Footprints from zoom ${FP_ZOOM}</label>
        <label class="mchk"><input type="checkbox" data-k="cap"> Leave large footprints out of the squares</label>
        <label class="mchk"><input type="checkbox" data-k="gbif"> GBIF occurrences (live)</label>
        <label class="mchk"><input type="checkbox" data-k="bio"> Biomes and ecoregions (RESOLVE 2017)</label>
        <label class="mchk"><input type="checkbox" data-k="labels"> Place names and borders</label>
        <label class="mchk"><input type="checkbox" data-k="rivers"> Rivers and lakes</label>
        <button type="button" class="btn sm wide mdraw">Draw an area to analyse</button>
      </div>
      <p class="mdrawhint" hidden>${DRAW_HINT}</p>
      <div class="mleg" aria-live="polite"></div>`;
    this.el = el;
    const v = state.view || {};
    // Without a saved view, the whole width of the world fits the map (at zoom 0 the world is 512 pixels wide).
    const fit = Math.max(0, Math.floor(Math.log2(Math.max(320, el.clientWidth) / 512) * 4) / 4);
    this.map = newMap(el.querySelector('.amap'), { center: [v.lat ?? 15, v.lon ?? 10], zoom: v.z ?? fit });
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    L.control.scale({ position: 'bottomright', imperial: false, maxWidth: 110 }).addTo(this.map);
    this.base = baseLayer(this.st.base).addTo(this.map);
    this.bioLayer = new CanvasLayer((ctx, t) => this.drawBiomes(ctx, t), { tileSize: 256, maxZoom: 17, updateWhenZooming: false, keepBuffer: 1, zIndex: 4, opacity: 0.72,
      attribution: 'Biomes and ecoregions: <a href="https://doi.org/10.1093/biosci/bix014">RESOLVE Ecoregions 2017</a> (CC BY 4.0)' });
    this.data = new CanvasLayer((ctx, t) => this.drawTile(ctx, t), { tileSize: 256, maxZoom: 17, updateWhenZooming: false, keepBuffer: 1, zIndex: 5, opacity: this.st.mode === 'regions' ? 0.7 : 1 }).addTo(this.map);
    this.overlays = {};
    this.liveLayer = L.layerGroup().addTo(this.map);
    this.areaLayer = L.layerGroup().addTo(this.map);
    this.rangeLayer = L.layerGroup().addTo(this.map);
    this.plLayer = L.layerGroup().addTo(this.map);
    this.hl = L.layerGroup().addTo(this.map);
    this.gbifLayer = null;
    this.bindControls();
    ['labels', 'rivers'].forEach(k => { if (this.st[k]) this.setOverlay(k, true); });
    if (this.st.bio) this.setBiomes(true);
    this.map.on('click', e => (this.drawing ? this.drawClick(e) : this.click(e)));
    this.map.on('dblclick', e => { if (this.drawing) { L.DomEvent.stop(e); this.finishDraw(); } });
    this.map.on('mousemove', e => this.drawMove(e));
    this.map.on('moveend', () => { this.legend(); this.drawPlaces(); this.on.move?.(this.view()); });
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
      else if (k === 'places') { this.st.places = x.checked; this.drawPlaces(); this.legend(); }
      else if (k === 'labels' || k === 'rivers') this.setOverlay(k, x.checked);
      else if (k === 'bio') this.setBiomes(x.checked);
      else { this.st[k] = x.checked; this.data.refresh(); this.legend(); }
      this.on.change?.(this.st);
    }));
    c.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => this.setMode(b.dataset.mode)));
    c.querySelector('.mdraw').addEventListener('click', () => (this.drawing ? this.cancelDraw() : this.startDraw()));
    const tg = this.el.querySelector('.mtoggle');
    tg.addEventListener('click', () => { const open = c.classList.toggle('open'); tg.setAttribute('aria-expanded', String(open)); });
  }

  setBase(k) {
    this.st.base = k;
    this.map.removeLayer(this.base);
    this.base = baseLayer(k).addTo(this.map);
    this.base.bringToBack();
    this.el.querySelector('.mctl select').value = k;
    // place names follow the base map: light lettering on dark maps and imagery, dark lettering on light maps
    if (this.st.labels) { this.setOverlay('labels', false, true); this.setOverlay('labels', true, true); }
    this.el.classList.toggle('darkbase', DARK_BASES.has(k));
    this.on.change?.(this.st);
  }

  setMode(m) {
    this.st.mode = m;
    this.data.setOpacity(m === 'regions' ? 0.7 : 1);
    this.el.querySelectorAll('.mctl .seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    this.data.refresh(); this.drawPlaces(); this.legend(); this.on.change?.(this.st);
  }

  setMask(mask) { this.mask = mask; this.data.refresh(); this.legend(); }

  setSquares(on) {
    this.st.sq = on;
    const box = this.el.querySelector('.mctl input[data-k=sq]');
    if (box) box.checked = on;
    this.data.refresh(); this.legend();
  }

  // Places that entries without coordinates name: rows from places.js and the number of such entries per place.
  setPlaces(rows, counts) { this.placeRows = rows; this.placeCounts = counts; this.drawPlaces(); this.legend(); }

  // Circles at the label point of each place, sized by the number of entries; larger places first, and circles that
  // would overlap a larger one are left out until the reader zooms in.
  drawPlaces() {
    this.plLayer.clearLayers();
    if (!this.st.places || !this.placeRows || this.st.mode === 'regions') return;
    const z = this.map.getZoom(), bounds = this.map.getBounds().pad(0.05), c = this.map.getCenter().lng, placed = [], C = this.placeCounts;
    const cand = this.placeRows.filter(r => C[r.i] > 0 && z >= PLACE_ZOOM[r.kind]).sort((a, b) => C[b.i] - C[a.i]);
    for (const r of cand) {
      const ll = L.latLng(r.lat, r.lon + 360 * Math.round((c - r.lon) / 360));
      if (!bounds.contains(ll)) continue;
      const pt = this.map.latLngToContainerPoint(ll), n = C[r.i], d = Math.round(20 + 5.5 * Math.log10(n + 1));
      if (placed.some(([x, y, dd]) => Math.hypot(x - pt.x, y - pt.y) < (d + dd) / 2 + 3)) continue;
      placed.push([pt.x, pt.y, d]);
      const m = L.marker(ll, { icon: L.divIcon({ className: 'pcw', html: `<span class="pc k-${r.kind}" style="width:${d}px;height:${d}px">${compactN(n)}</span>`, iconSize: [d, d] }),
        title: `${r.name}: ${fmt(n)} entries name it and have no coordinates`, alt: r.name, riseOnHover: true });
      m.on('click', () => this.on.place?.(r));
      m.addTo(this.plLayer);
      if (placed.length >= 240) break;
    }
  }

  // Shade botanical areas: features [{ rings, status }] with status native, introduced or extinct.
  setRange(features, info = null) {
    this.rangeLayer.clearLayers();
    this.rangeInfo = info;
    for (const f of features || []) {
      const col = RANGE[f.status] || RANGE.native;
      L.polygon(f.rings, { color: col, weight: 1, opacity: 0.9, fillColor: col, fillOpacity: f.status === 'extinct' ? 0.2 : 0.38, dashArray: f.doubtful ? '4 4' : null, interactive: false }).addTo(this.rangeLayer);
    }
    this.legend();
  }

  // Outline of a place (rings of [lat, lon]).
  highlightRings(rings) {
    this.hl.clearLayers();
    if (rings && rings.length) L.polygon(rings, { color: SEL, weight: 2.5, fill: false, interactive: false }).addTo(this.hl);
  }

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
      // one taxon: the density tiles; several (a group of families): the ad hoc tiles, which take several keys
      const keys = taxonKey ? [].concat(taxonKey) : [], tk = keys.map(k => `&taxonKey=${k}`).join('');
      this.gbifLayer = L.tileLayer(`https://api.gbif.org/v2/map/occurrence/${keys.length > 1 ? 'adhoc' : 'density'}/{z}/{x}/{y}@${RX}x.png?srs=EPSG:4326&style=purpleYellow.point${tk}`,
        { tileSize: 512, zoomOffset: -1, minNativeZoom: 1, maxNativeZoom: 17, maxZoom: 17, minZoom: taxonKey ? 0 : GBIF_ZOOM, opacity: 0.75, zIndex: 3, attribution: GBIF_ATTR }).addTo(this.map);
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
    else if (this.st.sq) {
      const b = binSize(z), ncol = Math.round(360 / b), nrow = Math.round(180 / b), e = 1e-9;
      const i0 = Math.max(0, Math.floor((lon0 + 180) / b + e)), i1 = Math.min(ncol - 1, Math.ceil((lon0 + span + 180) / b - e) - 1);
      const j0 = Math.max(0, Math.floor((90 - lat0) / b + e)), j1 = Math.min(nrow - 1, Math.ceil((90 - lat0 + span) / b - e) - 1);
      if (i1 >= i0 && j1 >= j0) {
        const counts = countBins(fp, i0, i1, j0, j1, b, this.mask, this.st.cap ? capSide(z) : Infinity), ni = i1 - i0 + 1;
        const sz = b * k, gap = sz >= 7 ? 1 : 0, dim = z >= FP_ZOOM && this.st.fp ? 0.85 : 1;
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
    ctx.lineWidth = 1.5; ctx.strokeStyle = FP_INK; ctx.fillStyle = 'rgba(11,57,69,0.1)';
    for (const p of fp.index.search(lon0 - pad, lat0 - span - pad, lon0 + span + pad, lat0 + pad)) {
      if ((this.mask && !this.mask[fp.ent[p]]) || fp.side[p] > ds) continue;
      const x = (fp.x0[p] - lon0) * k, y = (lat0 - fp.y1[p]) * k, w = (fp.x1[p] - fp.x0[p]) * k, h = (fp.y1[p] - fp.y0[p]) * k;
      if (w < 3 && h < 3) { pts.push([x + w / 2, y + h / 2]); continue; }
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
    }
    ctx.fillStyle = FP_INK; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
    for (const [x, y] of pts) { ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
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

  // What a click at a point asks about: footprints under the pointer (from zoom 6), the square, the region cell.
  infoAt(lon, lat) {
    lon = wrapLon(lon); lat = Math.max(-90, Math.min(90, lat));
    const z = this.tileZoom(), hits = this.st.fp && z >= FP_ZOOM ? this.hitTest(lon, lat) : [];
    const b = binSize(z), { i, j } = binAt(lon, lat, b);
    const r = this.labels.res, cell = Math.min(this.labels.nr - 1, Math.floor((90 - lat) / r)) * this.labels.nc + Math.min(this.labels.nc - 1, Math.floor((lon + 180) / r));
    return { lon, lat, z, hits, mode: this.st.mode, bin: { i, j, b, box: binBox(i, j, b) }, cell };
  }

  click(e) { this.on.click?.(this.infoAt(e.latlng.lng, e.latlng.lat)); }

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
      html = `<strong>Entries per region named</strong>${br ? br.map((v, i) => `<span><i style="background:${RG_COLORS[i]}"></i>${fmt(v)}${i + 1 < br.length ? '–' + fmt(br[i + 1] - 1) : ' or more'}</span>`).join('') : '<span>none</span>'}
        <small>Entries without coordinates or a named place that name a continent, sea or ocean; each region takes one colour.</small>`;
    } else if (!this.st.sq) {
      html = '<strong>Dataset squares are hidden</strong><small>Tick “Dataset squares” under Layers to show them again.</small>';
    } else {
      html = `<strong>Datasets per ${deg(b)} square</strong>${SQ.labels.map((l, i) => `<span><i style="background:${SQ.colors[i]};opacity:${SQ.alpha[i]}"></i>${l}</span>`).join('')}
        <small>A square counts the datasets whose footprint overlaps it${this.st.cap ? `, among footprints up to about ${km(cap)} across; larger ones are listed when you click` : ', whatever their size'}.${z < FP_ZOOM && this.st.fp ? ` Zoom in to level ${FP_ZOOM} to see each footprint.` : ''}</small>`;
    }
    if (this.st.places && this.st.mode !== 'regions' && this.placeRows) html += `<small><i class="pcl"></i>Circles: entries without coordinates that name the place (country, state, landform, sea or ecoregion); click one to list them.</small>`;
    if (this.st.gbif) html += `<small><i class="gb"></i>${this.taxonKey ? 'GBIF occurrences of the searched taxon' : `GBIF occurrences from zoom ${GBIF_ZOOM}`}, live: purple few, yellow many; zoom in to see single records.</small>`;
    if (this.st.bio) html += `<details class="bleg"${this.st.sq ? '' : ' open'}><summary>Biomes (RESOLVE Ecoregions 2017)</summary>${BIOMES.map(([, name, col]) => `<span><i style="background:${col}"></i>${name}</span>`).join('')}<small>Ecoregion borders from zoom 5; click the map for the ecoregion and its datasets.</small></details>`;
    if (this.liveCount) html += `<small><i class="lv"></i>${fmt(this.liveCount)} places of records outside the catalogue (live from Zenodo and DataCite); click one for its link.</small>`;
    if (this.rangeInfo) html += `<small><i style="background:${RANGE.native}"></i>native <i style="background:${RANGE.introduced}"></i>introduced <i style="background:${RANGE.extinct}"></i>extinct: botanical areas of ${esc2(this.rangeInfo)} (WCVP).</small>`;
    box.innerHTML = html;
  }

  // ---- overlays: place names and borders, rivers and lakes
  setOverlay(kind, on, keepState = false) {
    if (this.overlays[kind]) { this.map.removeLayer(this.overlays[kind]); delete this.overlays[kind]; }
    if (on) this.overlays[kind] = overlayLayer(kind, DARK_BASES.has(this.st.base)).addTo(this.map);
    if (!keepState) this.st[kind] = on;
    const box = this.el.querySelector(`.mctl input[data-k=${kind}]`);
    if (box && !keepState) box.checked = on;
  }

  // ---- biomes and ecoregions (RESOLVE Ecoregions 2017): biome colours, ecoregion borders from zoom 5. The 0.1-degree
  // grid (data/places/eco01.bin.gz) below zoom 6, the 0.05-degree place tiles from zoom 6.
  setBiomes(on) {
    this.st.bio = on;
    const box = this.el.querySelector('.mctl input[data-k=bio]');
    if (box) box.checked = on;
    if (!on) { this.map.removeLayer(this.bioLayer); this.legend(); return; }
    Promise.all([loadPlaces(), loadEcoGrid()]).then(([P, grid]) => {
      if (!this.bioLut) {
        this.bioLut = new Uint32Array(P.eco.length + 1);
        const le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
        P.eco.forEach((r, i) => {
          const h = (r[5] || '#cccccc').replace('#', ''), R = parseInt(h.slice(0, 2), 16), G = parseInt(h.slice(2, 4), 16), B = parseInt(h.slice(4, 6), 16);
          this.bioLut[i + 1] = le ? ((255 << 24) | (B << 16) | (G << 8) | R) >>> 0 : ((R << 24) | (G << 16) | (B << 8) | 255) >>> 0;
        });
        this.bioEdge = le ? 0xff3a3a3a : 0x3a3a3aff;   // ecoregion borders, dark grey
      }
      this.ecoGrid = grid; this.ecoRes = P.res; this.ecoTileDeg = P.tile;
      if (this.st.bio && !this.map.hasLayer(this.bioLayer)) this.bioLayer.addTo(this.map);
      this.bioLayer.refresh(); this.legend();
    });
  }

  drawBiomes(ctx, { z, span, lon0, lat0 }) {
    const g = this.ecoGrid, lut = this.bioLut;
    if (!g || !lut) return;
    const cv = ctx.canvas, W = cv.width, H = cv.height, img = ctx.createImageData(W, H), px = new Uint32Array(img.data.buffer), d = span / W;
    const fine = z >= 6, T = this.ecoTileDeg, R = this.ecoRes, n = Math.round(T / R), missing = new Set();
    const tileOf = new Map();
    const at = (lon, lat) => {
      const x = lon + 180, y = 90 - lat;
      if (x < 0 || x >= 360 || y < 0 || y >= 180) return 0;
      if (!fine) return g[Math.floor(y * 10) * 3600 + Math.floor(x * 10)];
      const tx = Math.floor(x / T), ty = Math.floor(y / T), key = `${tx}_${ty}`;
      let t = tileOf.get(key);
      if (t === undefined) { t = placeTile(key, true); tileOf.set(key, t); if (t === 'pending') missing.add(key); }
      if (!t || t === 'pending') return t === 'pending' ? g[Math.floor(y * 10) * 3600 + Math.floor(x * 10)] : 0;
      return t[4 * n * n + Math.min(n - 1, Math.floor((y - ty * T) / R)) * n + Math.min(n - 1, Math.floor((x - tx * T) / R))];
    };
    const row = new Uint16Array(W), prev = new Uint16Array(W), edges = z >= 5;
    for (let j = 0; j < H; j++) {
      const lat = lat0 - (j + 0.5) * d;
      for (let i = 0; i < W; i++) row[i] = at(lon0 + (i + 0.5) * d, lat);
      for (let i = 0; i < W; i++) {
        const v = row[i];
        if (!v) continue;
        const edge = edges && ((i + 1 < W && row[i + 1] !== v) || (j > 0 && prev[i] !== v));
        px[j * W + i] = edge ? this.bioEdge : lut[v];
      }
      prev.set(row);
    }
    ctx.putImageData(img, 0, 0);
    if (missing.size) Promise.all([...missing].map(k => placeTile(k))).then(() => this.bioLayer.refresh());
  }

  // ---- live records from outside the catalogue: [{ title, url, source, year, places: [[w, s, e, n]] }]
  setLive(items) {
    this.liveLayer.clearLayers();
    this.liveCount = 0;
    for (const it of items || []) for (const [w, s, e, n] of it.places || []) {
      const pop = `<b>${esc2(it.title)}</b><br><span class="small">${esc2(it.source)}${it.year ? `, ${esc2(it.year)}` : ''}</span><br><a href="${esc2(it.url)}" target="_blank" rel="noopener">Open the record ↗</a>`;
      const m = w === e && s === n ? L.circleMarker([s, w], { radius: 6, color: '#ffffff', weight: 1.5, fillColor: LIVE_INK, fillOpacity: 0.95 })
        : L.rectangle([[s, w], [n, w > e ? e + 360 : e]], { color: LIVE_INK, weight: 1.5, dashArray: '5 4', fillOpacity: 0.06 });
      m.bindPopup(pop, { maxWidth: 300 }).addTo(this.liveLayer);
      this.liveCount++;
    }
    this.legend();
  }

  // ---- drawn area to analyse
  startDraw() {
    this.cancelDraw(true);
    this.drawing = { pts: [], line: L.polyline([], { color: AREA_INK, weight: 2, dashArray: '6 5', interactive: false }).addTo(this.areaLayer),
      rubber: L.polyline([], { color: AREA_INK, weight: 1.5, opacity: 0.7, interactive: false }).addTo(this.areaLayer), dots: L.layerGroup().addTo(this.areaLayer) };
    this.map.doubleClickZoom.disable();
    this.el.classList.add('drawing');
    clearTimeout(this.hintTimer);
    const hint = this.el.querySelector('.mdrawhint'); hint.textContent = DRAW_HINT; hint.hidden = false;
    this.el.querySelector('.mdraw').textContent = 'Cancel drawing';
    this.escKey = ev => { if (ev.key === 'Escape') this.cancelDraw(); };
    document.addEventListener('keydown', this.escKey);
  }
  drawClick(e) {
    const D = this.drawing, ll = e.latlng, pts = D.pts;
    if (pts.length >= 3) {
      const a = this.map.latLngToContainerPoint(pts[0]), b = this.map.latLngToContainerPoint(ll);
      if (Math.hypot(a.x - b.x, a.y - b.y) < 12) { this.finishDraw(); return; }
    }
    if (pts.length) { const q = this.map.latLngToContainerPoint(pts[pts.length - 1]), b = this.map.latLngToContainerPoint(ll); if (Math.hypot(q.x - b.x, q.y - b.y) < 4) return; }
    pts.push(ll);
    D.line.setLatLngs(pts);
    L.circleMarker(ll, { radius: pts.length === 1 ? 6 : 4, color: AREA_INK, weight: 2, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(D.dots);
  }
  drawMove(e) {
    const D = this.drawing;
    if (!D || !D.pts.length) return;
    D.rubber.setLatLngs([D.pts[D.pts.length - 1], e.latlng, ...(D.pts.length >= 2 ? [D.pts[0]] : [])]);
  }
  finishDraw() {
    const D = this.drawing;
    if (!D) return;
    const pts = D.pts.map(p => [p.lng, p.lat]);
    this.cancelDraw(true);
    if (pts.length < 3) { this.cancelDraw(); return; }
    // bring the area into -180..180 by whole turns of the world
    const shift = 360 * Math.round(pts.reduce((s, p) => s + p[0], 0) / pts.length / 360);
    const ring = pts.map(([x, y]) => [+(x - shift).toFixed(6), +y.toFixed(6)]);
    if (ring.some(([x]) => x < -180 || x > 180)) {     // the services below take polygons within -180..180 only
      const h = this.el.querySelector('.mdrawhint');
      h.textContent = 'This area crosses the 180° meridian. Draw it on one side of the meridian.';
      h.hidden = false;
      clearTimeout(this.hintTimer);
      this.hintTimer = setTimeout(() => { h.hidden = true; h.textContent = DRAW_HINT; }, 6000);
      return;
    }
    ring.push(ring[0].slice());
    this.showArea(ring);
    this.on.area?.(ring);
  }
  cancelDraw(quiet = false) {
    if (this.escKey) { document.removeEventListener('keydown', this.escKey); this.escKey = null; }
    if (this.drawing) { this.areaLayer.clearLayers(); this.drawing = null; }
    this.map.doubleClickZoom.enable();
    this.el.classList.remove('drawing');
    const h = this.el.querySelector('.mdrawhint'); if (h) h.hidden = true;
    const b = this.el.querySelector('.mdraw'); if (b) b.textContent = 'Draw an area to analyse';
    if (!quiet) this.on.drawCancel?.();
  }
  // An image over the map (an index computed by a tool), bounds [[s, w], [n, e]], with its credit line; null removes it.
  setImage(url, bounds, attribution = '') {
    if (this.imgLayer) { this.map.removeLayer(this.imgLayer); this.imgLayer = null; }
    if (url) this.imgLayer = L.imageOverlay(url, bounds, { opacity: 0.92, zIndex: 7, interactive: false, attribution }).addTo(this.map);
  }
  showArea(ring) {
    this.areaLayer.clearLayers();
    if (ring) L.polygon(ring.map(([x, y]) => [y, x]), { color: AREA_INK, weight: 2.5, fillColor: AREA_INK, fillOpacity: 0.08, interactive: false }).addTo(this.areaLayer);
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
