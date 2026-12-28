# GeoBio Atlas

A zoomable world map and search engine for the entries of two open catalogues of geospatial and biodiversity
datasets.

**Live site:** https://ehsanrahimi666.github.io/geobio-atlas/

GeoBio Atlas reads two versioned catalogues and shows which datasets exist for a place, a theme or a group of
organisms, and where to get them:

- *A global catalogue of geospatial datasets*, release 1.0.0: 285,721 entries and 1,216,542 items inside 3,848
  series ([10.5281/zenodo.25416037](https://doi.org/10.5281/zenodo.25416037)).
- *A global catalogue of biodiversity datasets*, release 1.0.1: 362,018 entries
  ([10.5281/zenodo.25175188](https://doi.org/10.5281/zenodo.25175188)).

Together they hold 647,739 entries; 17,606 geospatial entries are also biodiversity entries.

## What the site does

- **Map.** A full-screen map in plate carrée (EPSG:4326) over the GBIF base map tiles, with towns, roads and labels
  at close zoom. Square cells count the datasets whose footprint (bounding box or point) overlaps them; the squares
  shrink as the map zooms in, from 5° to 0.0001°. By default a square counts only footprints at most 16 squares and
  at most 10° wide and tall, so that continent-wide boxes do not fill every square; the larger ones are listed in
  the side panel, and a map setting counts them too. From zoom level 6 each point, and each box counted in the squares, is drawn and opens its
  dataset. A second layer colours the continents, seas and oceans by the number of biodiversity entries that name
  them, since these entries give region names rather than coordinates (173,511 of the 362,018 name at least one). GBIF occurrences can be added as a live
  layer. The side panel summarises the datasets in view and, for a clicked square, lists its datasets, the
  biodiversity datasets for its region and live species counts from GBIF and iNaturalist.
- **Search.** Full-text search over all entries, shown as a list, on the map or as a dashboard of counts. Every word
  must appear in the title or in the themes, taxon groups, data types, realms, keywords (geospatial entries), host or
  repository, or regions of an entry; descriptions are not searched. Filters cover catalogue, theme, taxon group,
  data type, licence, access, publication year, region and area.
- **Dashboard.** Counts of both catalogues by theme, taxon group, data type, year, host or repository, source,
  licence, access, extent and resolution.
- **Dataset pages.** Each entry has a page (for example `#/dataset/BDC-004231`) with its catalogue record, any known
  problem of the entry, live metadata from DataCite, a location map and the R code that finds it again.
- **About.** The text of the About page is in `content/about.html` (see below).

The site is static: everything it needs is in `data/`, and the browser loads the base map tiles from GBIF and calls
the GBIF, iNaturalist and DataCite APIs directly when a live panel or layer loads, so these services receive the
visitor's requests. The site sets no cookies and serves its own fonts. iNaturalist requests are spaced at least one
second apart.

## Editing the About page

`content/about.html` holds the About page as plain HTML: headings (`<h2>`), paragraphs, lists, a table and the team
cards. Edit or add sections there; the site loads the file as it is. Elements such as
`<span data-stat="geo_entries"></span>` are filled with counts from `data/map/site.json` and
`data/map/fp_meta.json`; the names that can be used are listed in `aboutView()` in `assets/js/app.js`, and
`tests/test_search.mjs` checks that every name used in the page is one of them.

## Rebuild the data

Requirements: Python 3.12 or later with the packages in `scripts/requirements.txt`, and Node.js 18 or later.
Download `catalogue.csv.gz` of both releases from Zenodo, then run:

```bash
scripts/run_all.sh GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ
```

The script installs the Node packages from `scripts/package-lock.json` and runs, in order,
`project_world.mjs` (cell labels from country and marine polygons), `build_map_data.py` and `pack_map_data.py`
(counts, cell labels and biodiversity regions), `build_footprints.py` (footprints and the pairs of entries shared by
the two catalogues), `build_search_index.py` (search index and records), `write_manifest.py` (checksums of every
file in `data/`, of the inputs and of the vendored libraries, in `data/manifest.json`) and `stamp_version.py` (one
build code in the URLs of the scripts, styles and data files, so that browsers load a new build as a whole), then
`check_squares.py` and the tests in `tests/test_search.mjs`. The build scripts check each catalogue file against the MD5 checksum of its
release before reading it.

`scripts/check_squares.py` recounts a fixed set of map squares from the release files by brute force and writes
`tests/expected_squares.json`, which the tests compare with the counts of the browser code. It reads the boxes with
the same rules (`scripts/common.py`), so it checks the counting, not the box rules.

Bundled inputs in `scripts/inputs/`:

- `ne_50m_geography_marine_polys.geojson`: Natural Earth 1:50m marine areas, version 5.1.2 (public domain), from
  the `v5.1.2` tag of github.com/nvkelso/natural-earth-vector. They name the seas and oceans of the map cells.
- `known_issues.csv`: entries with a documented problem (wrong coordinates in the source record, out of scope,
  a data type taken from a species name). The pages show the note; entries with known wrong boxes are not drawn,
  and out-of-scope entries get no core-set bonus in the ranking. Rules in `scripts/common.py` add placeholder boxes,
  points at the corners of the map, boxes of zero width on the antimeridian and boxes that cross the antimeridian
  over 300° or more.

## Layout

| Path | Contents |
| --- | --- |
| `index.html`, `assets/` | The website: styles, scripts, fonts and the Leaflet and Flatbush libraries |
| `content/about.html` | Text of the About page |
| `data/map/` | Footprints (`fp.bin.gz`), shared entries (`twins.bin.gz`), cell labels, region keys and summary counts |
| `data/search/` | Search index: code lists, per-entry attributes and 512 buckets of postings |
| `data/rec/` | Catalogue records in blocks of 512 entries |
| `data/manifest.json` | Inputs, software versions and checksums of the data files and libraries |
| `scripts/` | The build scripts, their bundled inputs and pinned package versions |
| `tests/` | Checks that the browser code reads the data as the build wrote it, and that map, lists and search agree |

## Licences and credits

- Code: MIT licence (`LICENSE`).
- Catalogue data in `data/`: derived from the two releases above (CC BY 4.0). Titles, descriptions and keywords
  copied from the sources remain subject to the terms of their sources, and each dataset keeps its own licence.
- Base map: tiles served by GBIF (tile.gbif.org), map data © OpenStreetMap contributors, © OpenMapTiles.
- Country boundaries and marine areas for the cell labels: Natural Earth (public domain), the countries through the
  world-atlas package. Country to continent assignment, used for the cell labels in `data/map/labels.json`:
  mledoze/countries (ODbL 1.0), through the world-countries package, split by location for countries that span
  continents.
- Fonts in `assets/fonts/`: Archivo, Inter and JetBrains Mono (SIL Open Font License 1.1, see the licence files
  there), from the Fontsource packages.
- `assets/vendor/`: Leaflet 1.9.4 (BSD 2-Clause licence) and Flatbush 4.10.0 (ISC licence); see the licence files
  there.
- Live data: GBIF.org, iNaturalist and DataCite, under their terms of use. GeoBio Atlas is not affiliated with or
  endorsed by them.

Maintainer: Ehsan Rahimi ([ORCID 0000-0002-8401-472X](https://orcid.org/0000-0002-8401-472X)).
