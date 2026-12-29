// Vascular plants by botanical area and the botanical areas of each species, from the World Checklist of Vascular
// Plants (WCVP version 16, Royal Botanic Gardens, Kew, CC BY 3.0). Files under data/plants, written by scripts/build_plants.py.
import { getGz, getJSON } from './core.js?v=ba8c7c8315';

export const plantsMeta = () => getJSON('data/plants/meta.json');
export const areaPlants = code => getGz(`data/plants/areas/${code}.json.gz`, true);

// Rows for a download: one per species of an area.
export function plantRows(A) {
  const status = f => [f & 1 ? 'introduced' : 'native', f & 2 ? 'extinct in the area' : '', f & 4 ? 'doubtfully present' : ''].filter(Boolean).join('; ');
  return { columns: [['name', 'Species'], ['family', 'Family'], ['status', 'Status in the area'], ['ipni', 'IPNI id'], ['url', 'Plants of the World Online']],
    rows: A.species.map(s => ({ name: s[0], family: A.families[s[1]], status: status(s[2]), ipni: s[3], url: s[3] ? `https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:${s[3]}` : '' })) };
}

// Areas of one accepted species: { name, ipni, family, areas: [[code, flags]] } or null.
export async function speciesRange(name) {
  const [meta, shard] = [await plantsMeta(), name.replace(/^[×+\s]+/, '').slice(0, 2).toLowerCase()];
  if (!meta.shards.includes(shard)) return null;
  const d = await getGz(`data/plants/species/${shard}.json.gz`, true), r = d[name];
  return r ? { name, ipni: r[0], family: meta.families[r[1]], areas: r[2] } : null;
}

// Outlines of the botanical areas: code -> rings of [lat, lon].
let outl = null;
export function areaOutlines() {
  if (!outl) outl = getGz('data/plants/tdwg3.json.gz', true).then(o => Object.fromEntries(Object.entries(o).map(([code, rings]) => [code, rings.map(ring => {
    const out = [];
    let x = 0, y = 0;
    for (let k = 0; k < ring.length; k += 2) { x += ring[k]; y += ring[k + 1]; out.push([y / 100, x / 100]); }
    return out;
  })])));
  return outl;
}

// The botanical areas of a species as GeoJSON (outlines simplified to 0.01 degree), for a GIS.
export async function rangeGeoJSON(range) {
  const [meta, outl] = await Promise.all([plantsMeta(), areaOutlines()]);
  const names = Object.fromEntries(meta.areas.map(a => [a[0], a[1]]));
  const status = f => (f & 2 ? 'extinct' : f & 1 ? 'introduced' : 'native');
  return {
    type: 'FeatureCollection',
    name: `${range.name}, botanical areas (WCVP)`,
    source: `${meta.citation}. Licence ${meta.licence}. Areas: level 3 of the World Geographical Scheme for Recording Plant Distributions (TDWG), outlines simplified to 0.01 degree.`,
    features: range.areas.map(([code, f]) => ({
      type: 'Feature',
      properties: { species: range.name, family: range.family, area_code: code, area_name: names[code] || '', status: status(f), doubtful: !!(f & 4) },
      geometry: { type: 'MultiPolygon', coordinates: (outl[code] || []).map(ring => [ring.map(([lat, lon]) => [lon, lat])]) },
    })),
  };
}
