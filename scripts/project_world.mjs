// Country geometry and cell labels for GeoBio Atlas.
// Inputs: Natural Earth countries from the world-atlas package (1:50m and 1:110m) with the ISO codes and UN regions
//   of the world-countries package (install with `npm ci` in scripts/), and the Natural Earth 1:50m marine areas
//   (scripts/inputs/ne_50m_geography_marine_polys.geojson, Natural Earth 5.1.2, public domain).
// Outputs: work/cell_labels.json, the country, continent, sea and ocean of each 2-degree cell (read by
//   build_map_data.py), and data/map/world110.json, the Equal Earth SVG paths of the 1:110m countries with the
//   projection used.
// Each cell is labelled at its centre with spherical point-in-polygon tests (d3.geoContains), which handle polygons
// that cross the antimeridian or contain a pole. Continents follow the location: a country that spans two
// continents is split at the usual boundaries (Russia at 60 degrees E, the Urals; overseas parts by position).
// Run: node scripts/project_world.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";
import * as d3 from "d3-geo";
import * as tj from "topojson-client";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = p => path.join(ROOT, p);
const require = createRequire(import.meta.url);
const countries = require("world-countries");
const atlas = res => JSON.parse(fs.readFileSync(require.resolve(`world-atlas/countries-${res}.json`)));
fs.mkdirSync(at("work"), { recursive: true });
fs.mkdirSync(at("data/map"), { recursive: true });

const RES = 2, NR = 180 / RES, NC = 360 / RES;
const meta = countries.map(x => ({ n: x.ccn3, name: x.name.common, region: x.region, sub: x.subregion }));
const byCode = Object.fromEntries(meta.filter(m => m.n).map(m => [m.n, m]));
// Natural Earth units without an ISO numeric code in world-countries
const FALLBACK = { "Somaliland": "Africa", "Kosovo": "Europe", "Indian Ocean Ter.": "Oceania", "Siachen Glacier": "Asia", "N. Cyprus": "Asia" };
const unRegion = m => !m ? "" : m.region === "Americas" ? (m.sub === "South America" ? "South America" : "North America")
  : m.region === "Antarctic" ? "Antarctica" : m.region;
const countryContinent = f => f.properties.name === "Antarctica" ? "Antarctica" : unRegion(byCode[f.id]) || FALLBACK[f.properties.name] || "";

// Continent of a point in a country that spans continents; other countries keep their UN region.
function continentAt(name, base, lon, lat) {
  if (name === "Russia") return lon >= 60 || lon < -150 ? "Asia" : "Europe";
  if (name === "Kazakhstan") return lon < 51.5 ? "Europe" : "Asia";                 // west of the Ural River
  if (name === "Turkey") return lon < 29.1 && lat > 40.6 ? "Europe" : "Asia";       // East Thrace
  if (name === "Egypt") return lon > 32.3 && lat > 27.5 ? "Asia" : "Africa";        // Sinai
  if (name === "France" || name === "Netherlands") {
    if (lon < -30) return lat < 10 ? "South America" : "North America";            // French Guiana; Caribbean islands
    if (lon > 40) return "Africa";                                                    // Réunion, Mayotte
  }
  if (name === "Spain" && lat < 30) return "Africa";                                  // Canary Islands
  if (name === "United States of America" && lon < -150 && lat < 30) return "Oceania"; // Hawaii
  if (name === "Chile" && lon < -100) return "Oceania";                               // Easter Island
  return base;
}
const SPANS = { "Russia": ["Europe", "Asia"], "Kazakhstan": ["Asia", "Europe"], "Turkey": ["Asia", "Europe"], "Egypt": ["Africa", "Asia"] };

// Natural Earth marine areas: [sea named in the biodiversity catalogue, ocean]. The Mediterranean is a region of its
// own in that catalogue; the Black Sea and the Caspian Sea have no region there. Arctic seas, Hudson Bay and Baffin
// Bay belong to the Arctic Ocean, as in the IHO limits of 1953; the seas of the East Indian Archipelago go to the
// Pacific except the Timor Sea and the Strait of Malacca, which go to the Indian Ocean.
const ATL = ["", "Atlantic"], PAC = ["", "Pacific"], IND = ["", "Indian Ocean"], ARC = ["", "Arctic Ocean"], STH = ["", "Southern Ocean"];
const MARINE = {
  "North Atlantic Ocean": ATL, "South Atlantic Ocean": ATL, "Bay of Biscay": ATL, "Bay of Fundy": ATL, "Gulf of Maine": ATL,
  "Gulf of Saint Lawrence": ATL, "Chesapeake Bay": ATL, "Labrador Sea": ATL, "Sargasso Sea": ATL, "English Channel": ATL,
  "Bristol Channel": ATL, "Irish Sea": ATL, "Inner Seas": ATL, "Gulf of Guinea": ATL, "Río de la Plata": ATL,
  "Golfo San Jorge": ATL, "Strait of Gibraltar": ATL, "Straits of Florida": ATL, "Amazon River": ATL,
  "North Sea": ["North Sea", "Atlantic"], "Baltic Sea": ["Baltic Sea", "Atlantic"], "Gulf of Bothnia": ["Baltic Sea", "Atlantic"],
  "Gulf of Finland": ["Baltic Sea", "Atlantic"], "Caribbean Sea": ["Caribbean", "Atlantic"], "Gulf of Honduras": ["Caribbean", "Atlantic"],
  "Gulf of Mexico": ["Gulf of Mexico", "Atlantic"], "Bahía de Campeche": ["Gulf of Mexico", "Atlantic"],
  "Mediterranean Sea": ["Mediterranean", ""], "Adriatic Sea": ["Mediterranean", ""], "Aegean Sea": ["Mediterranean", ""],
  "Balearic Sea": ["Mediterranean", ""], "Ionian Sea": ["Mediterranean", ""], "Tyrrhenian Sea": ["Mediterranean", ""],
  "Golfe du Lion": ["Mediterranean", ""], "Black Sea": ["", ""], "Caspian Sea": ["", ""],
  "North Pacific Ocean": PAC, "South Pacific Ocean": PAC, "Bering Sea": ["Bering Sea", "Pacific"], "Bristol Bay": ["Bering Sea", "Pacific"],
  "South China Sea": ["South China Sea", "Pacific"], "Gulf of Thailand": ["South China Sea", "Pacific"],
  "Gulf of Tonkin": ["South China Sea", "Pacific"], "Taiwan Strait": ["South China Sea", "Pacific"],
  "Luzon Strait": ["South China Sea", "Pacific"], "Strait of Singapore": ["South China Sea", "Pacific"],
  "Coral Sea": ["Coral Sea", "Pacific"], "Great Barrier Reef": ["Coral Sea", "Pacific"], "East China Sea": PAC, "Yellow Sea": PAC,
  "Bo Hai": PAC, "Sea of Japan": PAC, "Sea of Okhotsk": PAC, "Shelikhova Gulf": PAC, "Inner Sea": PAC, "Korea Strait": PAC,
  "Philippine Sea": PAC, "Celebes Sea": PAC, "Sulu Sea": PAC, "Molucca Sea": PAC, "Banda Sea": PAC, "Ceram Sea": PAC,
  "Java Sea": PAC, "Makassar Strait": PAC, "Arafura Sea": PAC, "Gulf of Carpentaria": PAC, "Bismarck Sea": PAC,
  "Solomon Sea": PAC, "Tasman Sea": PAC, "Bay of Plenty": PAC, "Gulf of Alaska": PAC, "Cook Inlet": PAC,
  "Golfo de California": PAC, "Golfo de Panamá": PAC, "Columbia River": PAC, "Yangtze River": PAC,
  "INDIAN OCEAN": IND, "Arabian Sea": IND, "Laccadive Sea": IND, "Bay of Bengal": IND, "Andaman Sea": IND, "Gulf of Mannar": IND,
  "Gulf of Kutch": IND, "Gulf of Oman": IND, "Persian Gulf": IND, "Gulf of Aden": IND, "Mozambique Channel": IND,
  "Strait of Malacca": IND, "Great Australian Bight": IND, "Timor Sea": IND, "Red Sea": ["Red Sea", "Indian Ocean"],
  "SOUTHERN OCEAN": STH, "Weddell Sea": STH, "Ross Sea": STH, "Amundsen Sea": STH, "Bellingshausen Sea": STH,
  "Scotia Sea": STH, "Drake Passage": STH,
  "Arctic Ocean": ARC, "Barents Sea": ARC, "Kara Sea": ARC, "Laptev Sea": ARC, "Beaufort Sea": ARC, "Chukchi Sea": ARC,
  "White Sea": ARC, "Greenland Sea": ARC, "Norwegian Sea": ARC, "Amundsen Gulf": ARC, "The North Western Passages": ARC,
  "Viscount Melville Sound": ARC, "Baffin Bay": ARC, "Melville Bay": ARC, "Davis Strait": ARC, "Hudson Bay": ARC,
  "James Bay": ARC, "Ungava Bay": ARC, "Hudson Strait": ARC,
};
const TITLE = { "INDIAN OCEAN": "Indian Ocean", "SOUTHERN OCEAN": "Southern Ocean" };

// Rings of a polygon that holds more than half the sphere are wound the wrong way for d3; reverse them.
function rewound(feature) {
  const fix = poly => (d3.geoArea({ type: "Polygon", coordinates: poly }) > 2 * Math.PI ? poly.map(r => r.slice().reverse()) : poly);
  const g = feature.geometry;
  const geometry = g.type === "Polygon" ? { type: "Polygon", coordinates: fix(g.coordinates) }
    : { type: "MultiPolygon", coordinates: g.coordinates.map(fix) };
  return { ...feature, geometry };
}

function indexed(features) {
  return features.map(f => ({ f, b: d3.geoBounds(f), area: d3.geoArea(f) }));
}
function inBounds([[w, s], [e, n]], lon, lat) {
  if (lat < s - 1e-9 || lat > n + 1e-9) return false;
  return w <= e ? lon >= w - 1e-9 && lon <= e + 1e-9 : lon >= w - 1e-9 || lon <= e + 1e-9;
}
const hits = (ix, lon, lat) => ix.filter(x => inBounds(x.b, lon, lat) && d3.geoContains(x.f, [lon, lat]));

const t50 = atlas("50m");
const land = indexed(tj.feature(t50, t50.objects.countries).features);
const marineFc = JSON.parse(fs.readFileSync(at("scripts/inputs/ne_50m_geography_marine_polys.geojson")));
const unknown = [...new Set(marineFc.features.map(f => f.properties.name).filter(n => !(n in MARINE)))];
if (unknown.length) throw new Error("Marine areas without an ocean assignment: " + unknown.join(", "));
const marine = indexed(marineFc.features.map(rewound));

const cells = [];
let fromNeighbours = 0, unlabelled = 0;
for (let r = 0; r < NR; r++) {
  for (let c = 0; c < NC; c++) {
    const lon = -180 + RES * (c + 0.5), lat = 90 - RES * (r + 0.5);
    const l = hits(land, lon, lat);
    if (l.length) {
      const f = l[0].f, name = f.properties.name;
      cells.push([name, continentAt(name, countryContinent(f), lon, lat), "", "", ""]);
      continue;
    }
    let m = hits(marine, lon, lat);
    if (!m.length && lat < -60) {
      // Antarctic ice shelves are in neither the land nor the marine polygons
      cells.push(["Antarctica", "Antarctica", "", "", ""]);
      continue;
    }
    // A centre in a gap between marine areas (straits, fjords, the East Siberian Sea, which the 1:50m marine areas
    // leave out): take the marine area met at the most points on the nearest ring of points around it.
    for (const radius of [0.9, 1.5, 2.5, 4, 6]) {
      if (m.length) break;
      const votes = new Map();
      for (let k = 0; k < 16; k++) {
        const t = (2 * Math.PI * k) / 16, y = Math.max(-89.9, Math.min(89.9, lat + radius * Math.sin(t)));
        let x = lon + (radius * Math.cos(t)) / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
        x = ((x + 540) % 360) - 180;
        for (const h of hits(marine, x, y)) votes.set(h, (votes.get(h) || 0) + 1);
      }
      m = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].area - b[0].area).map(([h]) => h);
      if (m.length) {
        fromNeighbours++;
        m = [m[0]];
      }
    }
    if (!m.length && lat > 60) {
      // the East Siberian Sea, which the 1:50m marine areas leave out
      cells.push(["", "", "Arctic Ocean", "", "Arctic Ocean"]);
      continue;
    }
    if (!m.length) {
      unlabelled++;
      cells.push(["", "", "", "", ""]);
      continue;
    }
    const best = m.reduce((a, b) => (b.area < a.area ? b : a));           // the most specific area: a sea before its ocean
    const name = best.f.properties.name, [sea, ocean] = MARINE[name];
    cells.push(["", "", TITLE[name] || name, sea, ocean]);
  }
}
fs.writeFileSync(at("work/cell_labels.json"), JSON.stringify({
  res: RES, nr: NR, nc: NC, fields: ["country", "continent", "water", "sea", "ocean"], cells,
}));
console.log("cells", cells.length, "land", cells.filter(x => x[0]).length, "water", cells.filter(x => x[2]).length,
  "water labelled from neighbouring points", fromNeighbours, "unlabelled", unlabelled);

// ---------------------------------------------------------------- 1:110m map for the browser
const t110 = atlas("110m");
const fc = tj.feature(t110, t110.objects.countries);
const W = 1000, H = 487;
const proj = d3.geoEqualEarth().fitExtent([[2, 2], [W - 2, H - 2]], { type: "Sphere" });
const svgPath = d3.geoPath(proj).digits(1);
const out = {
  w: W, h: H, scale: proj.scale(), translate: proj.translate(),
  sphere: svgPath({ type: "Sphere" }), graticule: svgPath(d3.geoGraticule10()),
  countries: fc.features.map(f => {
    const name = f.properties.name, c = countryContinent(f);
    return { id: f.id || "", n: name, c: SPANS[name] || (c ? [c] : []), d: svgPath(f) };
  }).filter(x => x.d),
};
fs.writeFileSync(at("data/map/world110.json"), JSON.stringify(out));
console.log("countries", out.countries.length, "without continent", out.countries.filter(x => !x.c.length).length);
