// geotiff.js (assets/vendor/geotiff.js, MIT licence), loaded the first time a tool reads a GeoTIFF.
let gtP = null;
export const loadGeoTIFF = () => (gtP ||= new Promise((ok, fail) => {
  if (globalThis.GeoTIFF) { ok(globalThis.GeoTIFF); return; }
  const s = document.createElement('script');
  s.src = 'assets/vendor/geotiff.js';
  s.onload = () => ok(globalThis.GeoTIFF);
  s.onerror = () => { gtP = null; fail(new Error('geotiff.js did not load')); };
  document.head.appendChild(s);
}));
