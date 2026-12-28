# GeoBio Atlas

A world map and search engine for the entries of two open catalogues of geospatial and biodiversity datasets.

**Live site:** https://ehsanrahimi666.github.io/geobio-atlas/

GeoBio Atlas reads two versioned catalogues and shows which datasets exist for a place, a theme or a group of
organisms, and where to get them:

- *A global catalogue of geospatial datasets*, release 1.0.0: 285,721 entries and 1,216,542 items inside 3,848
  series ([10.5281/zenodo.25416037](https://doi.org/10.5281/zenodo.25416037)).
- *A global catalogue of biodiversity datasets*, release 1.0.1: 362,018 entries
  ([10.5281/zenodo.25175188](https://doi.org/10.5281/zenodo.25175188)).

Together they hold 647,739 entries; 17,606 geospatial entries are also biodiversity entries.

## What the site does

- **Explore map.** A 2° grid counts the geospatial entries whose bounding box overlaps each cell. Global entries
  and placeholder boxes at 0°, 0° are not drawn. Each cell is labelled with its country and continent, or with its
  sea and ocean, by spherical point-in-polygon tests on Natural Earth polygons. A second layer counts the
  biodiversity entries that name the cell's continent, sea or ocean. Click a cell to see its themes, the most local
  datasets, the biodiversity datasets for its region and live species records from GBIF and iNaturalist.
- **Search.** Full-text search over all entries. Every word must appear in the title or in the themes, taxon groups,
  data types, realms, keywords (geospatial entries), host or repository, or regions of an entry; descriptions are
  not searched. Filters cover catalogue, theme, taxon group, data type, licence, access and publication year, and a
  side panel gives live GBIF and iNaturalist counts when the query names a group of organisms or a scientific name.
- **Dataset pages.** Each entry has a page (for example `#/dataset/BDC-004231`) with its catalogue record, any known
  problem of the entry, live metadata from DataCite, a location map and the R code that finds it again.

The site is static: everything it needs is in `data/`, and the browser calls the GBIF, iNaturalist and DataCite
APIs directly when a live panel loads, so these services receive the visitor's requests. The site sets no cookies
and serves its own fonts. iNaturalist requests are spaced at least one second apart.

## Rebuild the data

Requirements: Python 3.10 or later with the packages in `scripts/requirements.txt`, and Node.js 18 or later.
Download `catalogue.csv.gz` of both releases from Zenodo, then run:

```bash
scripts/run_all.sh GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ
```

The script installs the Node packages from `scripts/package-lock.json` and runs, in order,
`project_world.mjs` (country geometry and cell labels), `build_map_data.py` and `pack_map_data.py` (map grid,
cell lists and counts), `build_search_index.py` (search index and records) and `write_manifest.py` (checksums of
every file in `data/` and of the inputs, in `data/manifest.json`) and `stamp_version.py` (one build code in the URLs
of the scripts, styles and data files, so that browsers load a new build as a whole), then the tests in
`tests/test_search.mjs`. The
build scripts check each catalogue file against the MD5 checksum of its release before reading it.

Bundled inputs in `scripts/inputs/`:

- `ne_50m_geography_marine_polys.geojson`: Natural Earth 1:50m marine areas, version 5.1.2 (public domain), from
  the `v5.1.2` tag of github.com/nvkelso/natural-earth-vector. They name the seas and oceans of the map cells.
- `known_issues.csv`: entries with a documented problem (wrong coordinates in the source record, out of scope,
  a data type taken from a species name). The pages show the note; entries with known wrong boxes are left out of
  the lists of local datasets, and out-of-scope entries get no core-set bonus in the ranking.

## Layout

| Path | Contents |
| --- | --- |
| `index.html`, `assets/` | The website: styles, scripts, fonts and the d3-geo and d3-array libraries |
| `data/map/` | Map grid, cell labels, entries listed per cell and summary counts |
| `data/search/` | Search index: code lists, per-entry attributes and 512 buckets of postings |
| `data/rec/` | Catalogue records in blocks of 512 entries |
| `data/manifest.json` | Inputs, software versions and checksums of the data files |
| `scripts/` | The build scripts, their bundled inputs and pinned package versions |
| `tests/` | Checks that the browser code reads the data as the build wrote it, and that map and search agree |

## Licences and credits

- Code: MIT licence (`LICENSE`).
- Catalogue data in `data/`: derived from the two releases above (CC BY 4.0). Titles, descriptions and keywords
  copied from the sources remain subject to the terms of their sources. Cite the releases, and the original
  datasets you use.
- Country boundaries and marine areas: Natural Earth (public domain), the countries through the world-atlas package.
  Country to continent assignment, used for the cell labels in `data/map/grid_base.json` and `world110.json`:
  mledoze/countries (ODbL 1.0), through the world-countries package, split by location for countries that span
  continents.
- Fonts in `assets/fonts/`: Archivo, Inter and JetBrains Mono (SIL Open Font License 1.1, see the licence files
  there), from the Fontsource packages.
- `assets/vendor/`: d3-geo and d3-array (ISC licence, see the licence files there).
- Live counts: GBIF.org, iNaturalist and DataCite, under their terms of use. GeoBio Atlas is not affiliated with
  or endorsed by them.

Maintainer: Ehsan Rahimi ([ORCID 0000-0002-8401-472X](https://orcid.org/0000-0002-8401-472X)).
