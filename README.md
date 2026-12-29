# GeoBio Atlas

A world map and search engine for the entries of two open catalogues of geospatial and biodiversity datasets. For
any place on Earth, or any area drawn on the map, it lists the catalogued datasets that cover it, newer records in
Zenodo and DataCite, what GBIF, iNaturalist and OBIS record there and which vascular plants the World Checklist of
Vascular Plants gives for it, with links to where the data can be obtained. Tools in the page list the satellite
scenes that exist for the place and compute spectral indices from Sentinel-2, MODIS time series, climate, soil and
the climatic niche of two areas, each with a methods paragraph and R and Python code. The atlas hosts no datasets;
it points to their sources and to public services.

**Live site:** https://ehsanrahimi666.github.io/geobio-atlas/

The atlas reads two versioned catalogues:

- *A global catalogue of geospatial datasets*, release 1.0.0: 285,721 entries and 1,216,542 items inside 3,848
  series ([10.5281/zenodo.25416037](https://doi.org/10.5281/zenodo.25416037)).
- *A global catalogue of biodiversity datasets*, release 1.0.1: 362,018 entries
  ([10.5281/zenodo.25175188](https://doi.org/10.5281/zenodo.25175188)).

Together they hold 647,739 entries; 17,606 geospatial entries are also biodiversity entries.

## Where the entries are

| Entries | How they are placed |
| ---: | --- |
| 204,749 | By coordinates: the bounding box or point of a geospatial entry, the points and boxes of the DataCite record of a biodiversity entry (for CropPol, its field sites), or the geospatial entry with the same DOI |
| 155,641 | By the places they name (country, state or province, landform, sea, ecoregion) in their title, keywords, description or DataCite record |
| 33,482 | Only by the continents, seas or oceans of the map that they name (173,511 biodiversity entries name at least one) |
| 28,545 | Global entries, listed for every place |
| 225,322 | No place given, or only “oceans” in general; found through search |

## What the site does

- **Map.** A map in plate carrée (EPSG:4326) that fills the page below a strip of key numbers, with base maps from
  GBIF (light, streets, atlas, dark), EOX (OpenStreetMap, topography, terrain, Sentinel-2 cloudless 2024, Blue
  Marble, night lights) and NASA GIBS (hillshade, relief with ocean depth, the latest MODIS image), and overlays of
  place names and borders, rivers and lakes, and biomes and ecoregions (RESOLVE 2017). Each layer can be turned off,
  the dataset squares included. Squares count the entries whose footprint overlaps them, from 5° at the lowest zoom level to
  0.0001° at the highest. By default a square counts only footprints at most 16 squares and at most 10° wide and
  tall, so that continent-wide boxes do not fill every square; a map setting counts them too. From zoom level 6
  each point, and each box up to that size, is drawn; larger boxes are listed when you click. Circles mark the places
  named by entries without coordinates, and the regions layer colours continents, seas and oceans by the entries
  that have neither coordinates nor a named place but name them. GBIF occurrences can be shown as a live layer.
- **Click anywhere.** The side panel reports for the point or square clicked: entries with coordinates there; entries
  that name its state, country, landforms, seas or ecoregion; entries placed only by its continent or ocean; global
  entries (listed once, not again under the places they name); records in Zenodo and DataCite that name the nearest
  town (Natural Earth populated places, within 60 km) or the state; GBIF records with species, years, datasets and
  IUCN Red List categories, and a table of records; iNaturalist observations; OBIS marine species; the vascular
  plants of the botanical area (WCVP); the analysis tools; and links about the place. Every list can be downloaded
  as CSV, Excel, tab-separated text, JSON, XML, RIS, BibTeX or Word.
- **Draw an area.** An area drawn on the map gets the same report for its outline (catalogue entries whose
  footprints touch it, GBIF records inside it, records outside the catalogue) and the analysis tools.
- **Analysis tools.** Satellite scenes (Sentinel-2, Landsat 8 and 9, Sentinel-1, Harmonized Landsat Sentinel-2,
  MODIS, VIIRS, ECOSTRESS, GEDI, ICESat-2 and SMAP) with dates, cloud cover, tiles and previews, from the Earth
  Search STAC API and NASA's Common Metadata Repository; NDVI, EVI, SAVI, NDRE, NDWI, NDMI, NBR or NDBI of the area
  from one Sentinel-2 Level-2A scene, computed in the browser from the scene's cloud-optimised GeoTIFFs (with
  geotiff.js), drawn on the map and downloadable as GeoTIFF; MODIS NDVI, EVI, land surface temperature, leaf area
  index, productivity and evapotranspiration from the ORNL DAAC; NASA POWER climate normals with the 19 bioclimatic
  variables; SoilGrids 2.0 soil properties at six depths from ISRIC's map service; and the climatic niche of two
  ecoregions or drawn areas (principal component analysis, kernel densities, Schoener's D, Hellinger's I and a
  permutation test of equivalency). Each tool gives a download, a methods paragraph with references from the DOI
  registry (`data/references.json`) and R and Python code that repeats it.
- **Records outside the catalogue.** Every search also asks Zenodo and DataCite for the same words; records with
  coordinates can be drawn on the map, and the Search page lists them in its own tab, page by page.
- **Search.** Suggestions while typing (words and phrases of titles, dataset names such as CropPol, places and GBIF
  taxa). Every word must appear in the title, themes, taxon groups, data types, realms, keywords, host or
  repository, or regions of an entry. Results are shown as a list, on the map (with the same click report), as a
  dashboard and as publications: the papers the catalogues link to the datasets found, with metadata from
  Crossref, and journal articles that Crossref finds for the search words. Filters cover catalogue, theme, taxon
  group, data type, licence, access, publication year, region, named place and area.
- **Species.** A scientific name shows its GBIF records on the map and, for a vascular plant species, the botanical
  areas where WCVP records it as native or introduced (downloadable as GeoJSON), with links to GBIF, Plants of the
  World Online and the IUCN Red List, and the list of GBIF datasets that hold its records.
- **Dashboard.** Links that open the map by theme or taxon group, and counts of both catalogues by theme, taxon
  group, data type, year, host or repository, source, licence, access, extent, resolution and place.
- **Dataset pages.** Each entry has a page (for example `#/dataset/BDC-004231`) with its catalogue record, places,
  footprints, live metadata from DataCite (or Crossref, for DOIs registered there), related papers, a location map,
  a link to everything else known at its place and the R code that finds it again.

The site is static: everything it needs is in `data/`. The browser loads base map tiles from GBIF, EOX and NASA GIBS
and calls the GBIF, iNaturalist, OBIS, Crossref, DataCite and Zenodo APIs, Earth Search, NASA CMR, the ORNL DAAC
MODIS service, NASA POWER and ISRIC's map service directly when a panel needs them, and reads Sentinel-2 files from
Amazon Web Services, so these services receive the visitor's requests (including the coordinates asked about). The site sets no cookies and serves its own fonts. iNaturalist requests are spaced at least one
second apart.

Not shown: range maps of the IUCN Red List, whose terms of use do not allow its spatial data, or lists made from
them, to be published again (the categories of species come from GBIF's copy of the Red List checklist); and
OpenAlex, whose API needs a key that a static site cannot keep private.

## Editing the About page

`content/about.html` holds the About page as plain HTML: headings (`<h2>`), paragraphs, lists, tables and the team
cards. Edit or add sections there; the site loads the file as it is. Elements such as
`<span data-stat="geo_entries"></span>` are filled with counts from `data/map/site.json` and
`data/map/fp_meta.json`; the names that can be used are listed in `aboutView()` in `assets/js/app.js`, and
`tests/test_search.mjs` checks that every name used in the page is one of them.

## Rebuild the data

Requirements: Python 3.12 or later with the packages in `scripts/requirements.txt`, Node.js 18 or later, and
`unzip`. Download `catalogue.csv.gz` of both releases from Zenodo, and `README.md` and `MANIFEST.csv` of the
geodata release into the folder of its catalogue (the build reads the number of series items from that README and
checks it against the manifest), then run:

```bash
scripts/run_all.sh GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ SRC_DIR
```

`SRC_DIR` is a folder for the place and plant sources; `scripts/fetch_place_sources.sh` downloads them into it and
checks them against the SHA-256 checksums in `scripts/inputs/place_sources.json`. The script then runs, in order:

1. `project_world.mjs`, `build_map_data.py`: cell labels (country, continent, sea) and counts.
2. `build_footprints.py`: footprints of the geospatial entries, the DataCite points and boxes of the biodiversity
   entries and the pairs of entries shared by the two catalogues.
3. `build_places.py` (with `gazetteer.py`): the places that entries name, matched as whole words against Natural
   Earth and RESOLVE names (also when a name follows a lower-case word without a space, as in flattened tables)
   with rules against false matches, the places at each point of a 0.05° grid, and outlines.
   `check_place_precision.py` draws a random sample of these matches for reading; the verdicts are kept in
   `scripts/checks/place_precision.csv`. `check_coordinates.py` lists the drawn footprints that lie more than 1° from
   the places their entry names (states, landforms, seas and ecoregions, or countries if it names none of these)
   and that a swap of latitude and longitude, or a change of sign, would put in one of them; the readings are kept in `scripts/checks/coordinate_screen.csv`, and the build stops if a
   footprint read as wrong is still drawn.
4. `build_plants.py`: the vascular plants of each botanical area and the areas of each species, from WCVP;
   `build_towns.py`: the towns of Natural Earth's populated places, for the nearest town of a click; a town whose
   name is one English word or has three letters or fewer is flagged, so that the search for records that name it
   also names its country.
5. `build_location_stats.py`, `pack_map_data.py`: how each entry is placed (`data/map/region_only.bin.gz` lists the
   entries placed only by a region), how often coordinates and named countries agree, the verdicts of the read
   sample, and the summary file of the site.
6. `build_search_index.py`: the search index, records, suggestions and the papers linked to entries.
7. `write_manifest.py`: checksums of every file in `data/`, of the inputs and of the vendored libraries, and the
   software versions, in `data/manifest.json`.
   The references of the analysis tools are copied from `scripts/inputs/references.json`, which
   `scripts/fetch_references.py` builds from the DOI registry (DOIs given, or found by a Crossref search with the
   first author and year checked).
8. `stamp_version.py`: one build code in the URLs of the scripts, styles and data files, so that browsers load a
   new build as a whole.
9. Checks: `check_squares.py` recounts a fixed set of map squares from the release files and the DataCite points by
   brute force; `check_plants.py` recounts plant lists from the WCVP files with the csv module; the tests in
   `tests/test_search.mjs` compare both with the browser code and check place lookups against known geography,
   suggestions, records, search counts and the numbers stated on the pages; `tests/test_tools.mjs` checks the
   bioclimatic variables, niche overlap, UTM and MODIS sinusoidal coordinates (against PROJ), areas, ecoregion
   boxes, the nearest town and its common-word flag, the Sentinel-2 reflectance parameters and the pixel under each
   grid cell, the GeoTIFF written for downloads (read back with geotiff.js), the names of two drawn areas in the
   niche comparison, and that every reference key cited by the tools is in `data/references.json`.

The build scripts check each catalogue file against the MD5 checksum of its release before reading it. The
parameters of the build (size limits, grid cells, the antimeridian and placeholder rules, the size cap of the
squares, the distances of the checks, the sample size and seed) are set in `scripts/config.py`; the ones the
website applies itself are written into `data/map/fp_meta.json`.

Bundled inputs in `scripts/inputs/`:

- `datacite_geo.jsonl.gz`: place names, points and boxes of the DataCite records of the biodiversity DOIs, harvested
  on 28 December 2026 by `scripts/harvest_datacite_geo.py` (DataCite metadata are CC0).
- `extra_sites.csv`: the field sites of CropPol, grouped by 0.5° cell, written by `scripts/build_extra_sites.py`
  from the CropPol field-level table at a fixed commit of github.com/ibartomeus/OBservData (its SHA-256 is checked;
  fields without coordinates and the fields placed at sea are left out).
- `place_sources.json`: download addresses, checksums and licences of the place and plant sources.
- `ne_50m_geography_marine_polys.geojson`: Natural Earth 1:50m marine areas, version 5.1.2 (public domain), from
  the `v5.1.2` tag of github.com/nvkelso/natural-earth-vector. They name the seas and oceans of the map cells.
- `known_issues.csv`: entries with a documented problem (wrong coordinates in the source record, out of scope,
  a data type taken from a species name), one row per problem. The pages show the note; entries with known wrong
  boxes are not drawn, and out-of-scope entries get no core-set bonus in the ranking. Rules in `scripts/common.py`
  add placeholder boxes, points at the corners of the map, boxes of zero width on the antimeridian, and boxes whose
  west and east edges may be the wrong way round: those that cross the antimeridian over 300° or more, and those
  that span 300° or more with both edges within 30° of the antimeridian and leave out a gap of 5° or more at it.
  Narrower boxes with the edges the wrong way round are listed one by one. Regions that the geodata release
  derived from a box left out in this way are not used either.
- `wrong_points.csv`: points that data.gov.au gives to records whose data lie elsewhere (defaults of the portal, and
  points geocoded from the wrong council or town); the entries at these points are not drawn, except those listed
  whose data do lie there, nor are boxes of series that have such a point on an edge.
- `wrong_parts.csv`: single wrong points or boxes of biodiversity entries that have several; the other parts are
  drawn.

## Layout

| Path | Contents |
| --- | --- |
| `index.html`, `assets/` | The website: styles, scripts, fonts and the Leaflet, Flatbush, fflate and geotiff.js libraries |
| `content/about.html` | Text of the About page |
| `data/map/` | Footprints (`fp.bin.gz`), shared entries (`twins.bin.gz`), cell labels, region keys and summary counts |
| `data/places/` | Places named by entries (`places.json`, `members.bin.gz`), the 0.05° place grid in 10° tiles, the 0.1° ecoregion grid (`eco01.bin.gz`), outlines, towns (`towns.json.gz`) |
| `data/plants/` | WCVP species of each botanical area, areas of each species, outlines of the botanical areas |
| `data/search/` | Search index: code lists, per-entry attributes, buckets of postings and the suggestion terms |
| `data/rec/` | Catalogue records in blocks of 512 entries |
| `data/references.json` | References cited by the analysis tools, as the DOI registry formats them |
| `data/manifest.json` | Inputs, software versions and checksums of the data files and libraries |
| `scripts/` | The build scripts, their bundled inputs and pinned package versions |
| `tests/` | Checks that the browser code reads the data as the build wrote it, and that map, lists and search agree |

## Licences and credits

- Code: MIT licence (`LICENSE`).
- `data/rec/`, `data/search/` and the footprints and counts in `data/map/`: derived from the two releases above
  (CC BY 4.0), with points and boxes from DataCite metadata (CC0) and the CropPol field sites (MIT licence). Titles,
  descriptions and keywords copied from the sources remain subject to the terms of their sources, and each dataset
  keeps its own licence.
- `data/map/labels.json`: derived from Natural Earth (public domain) and mledoze/countries, so it is under the Open
  Database License 1.0 like that source.
- `data/places/`: Natural Earth (public domain) and RESOLVE Ecoregions 2017 (CC BY 4.0), with the botanical areas
  below; the lists of entries per place are derived from the releases (CC BY 4.0).
- `data/plants/`: the World Checklist of Vascular Plants (CC BY 3.0), with outlines of the botanical areas below.
- Places: Natural Earth 1:10m countries, states and provinces, geography regions and marine areas, version 5.1.2
  (public domain); RESOLVE Ecoregions 2017 (Dinerstein et al. 2017, BioScience 67: 534–545,
  [10.1093/biosci/bix014](https://doi.org/10.1093/biosci/bix014); CC BY 4.0).
- Plants: World Checklist of Vascular Plants, version 16, Royal Botanic Gardens, Kew (CC BY 3.0; Govaerts et al.
  2021, Scientific Data 8: 215, [10.1038/s41597-021-00997-6](https://doi.org/10.1038/s41597-021-00997-6)), with
  the level-3 areas of the World Geographical Scheme for Recording Plant Distributions (Biodiversity Information
  Standards, TDWG) as published at github.com/tdwg/wgsrpd, a repository that states no licence for its polygons.
- CropPol field sites: Allen-Perkins et al. (2022), Ecology 103: e3614,
  [10.1002/ecy.3614](https://doi.org/10.1002/ecy.3614); data from github.com/ibartomeus/OBservData (MIT licence).
- Base map: tiles served by GBIF (tile.gbif.org), map data © OpenStreetMap contributors, © OpenMapTiles.
- Country boundaries and marine areas for the cell labels: Natural Earth (public domain), the countries through the
  world-atlas package. Country to continent assignment, used for the cell labels in `data/map/labels.json`:
  mledoze/countries (ODbL 1.0), through the world-countries package, split by location for countries that span
  continents.
- Fonts in `assets/fonts/`: Archivo, Inter and JetBrains Mono (SIL Open Font License 1.1, see the licence files
  there), from the Fontsource packages.
- `assets/vendor/`: Leaflet 1.9.4 (BSD 2-Clause licence), Flatbush 4.10.0 (ISC licence), fflate 0.8.2 (MIT
  licence) and geotiff.js 2.1.3 (MIT licence; the browser build, with its source-map comment removed); see the
  licence files there. The geotiff.js build bundles lerc, pako, zstddec, quick-lru, xml-utils, web-worker,
  parse-headers and @petamoriken/float16, whose licences are in `assets/vendor/THIRD-PARTY-geotiff.txt`.
- Towns (`data/places/towns.json.gz`): Natural Earth 1:10m populated places, version 5.1.2 (public domain).
- Base maps: EOX::Maps (rendering © EOX IT Services GmbH; data © OpenStreetMap contributors and others), Sentinel-2
  cloudless 2024 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024; CC BY-NC-SA 4.0), Blue
  Marble and Black Marble (NASA Earth Observatory), and NASA GIBS layers (ASTER GDEM shaded relief, Blue Marble
  relief and bathymetry, MODIS Terra corrected reflectance).
- Live data: GBIF.org, iNaturalist, OBIS, Crossref, DataCite, Zenodo, Element 84's Earth Search, NASA CMR, the ORNL
  DAAC, NASA POWER, ISRIC SoilGrids and the Copernicus Sentinel-2 files of the Registry of Open Data on AWS, under
  their terms of use. GeoBio Atlas is not affiliated with or endorsed by them.

Maintainer: Ehsan Rahimi ([ORCID 0000-0002-8401-472X](https://orcid.org/0000-0002-8401-472X)).
