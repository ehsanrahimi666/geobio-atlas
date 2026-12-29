#!/usr/bin/env bash
# Rebuild every file in data/ from the two catalogue releases and the place and plant sources, write the manifest and
# run the tests.
# Usage (from any folder): scripts/run_all.sh GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ SRC_DIR
# SRC_DIR holds the sources of scripts/inputs/place_sources.json (scripts/fetch_place_sources.sh downloads and checks
# them). The DataCite place names and coordinates of the biodiversity DOIs are read from
# scripts/inputs/datacite_geo.jsonl.gz (scripts/harvest_datacite_geo.py, harvest of 28 December 2026), and the field
# sites of CropPol from scripts/inputs/extra_sites.csv (scripts/build_extra_sites.py). The folder of GEO must also hold
# README.md and MANIFEST.csv of the geodata release (the number of series items). The references of the analysis
# tools are kept in scripts/inputs/references.json (scripts/fetch_references.py) and copied to data/.
# Requires Python 3.12 or later with scripts/requirements.txt, and Node.js 18 or later. The log goes to work/build.log.
set -euo pipefail
GEO=$(realpath "$1"); BIO=$(realpath "$2"); SRC=$(realpath -m "$3")
cd "$(dirname "$0")/.."
mkdir -p work
{
  (cd scripts && npm ci --no-audit --no-fund)
  scripts/fetch_place_sources.sh "$SRC"
  node scripts/project_world.mjs
  python3 scripts/build_map_data.py "$GEO" "$BIO"
  python3 scripts/build_footprints.py "$GEO" "$BIO" scripts/inputs/datacite_geo.jsonl.gz
  (cd scripts && python3 build_places.py "$GEO" "$BIO" "$SRC" inputs/datacite_geo.jsonl.gz)
  python3 scripts/build_plants.py "$SRC"
  python3 scripts/build_towns.py "$SRC"
  python3 scripts/check_coordinates.py "$GEO" "$BIO"
  python3 scripts/check_place_precision.py "$GEO" "$BIO"
  python3 scripts/build_location_stats.py "$GEO" "$BIO" "$SRC"
  python3 scripts/pack_map_data.py
  python3 scripts/build_search_index.py "$GEO" "$BIO"
  cp scripts/inputs/references.json data/references.json
  python3 scripts/write_manifest.py "$GEO" "$BIO"
  python3 scripts/stamp_version.py
  python3 scripts/check_squares.py "$GEO" "$BIO"
  python3 scripts/check_plants.py "$SRC"
  node tests/test_search.mjs
  node tests/test_tools.mjs
} 2>&1 | tee work/build.log
