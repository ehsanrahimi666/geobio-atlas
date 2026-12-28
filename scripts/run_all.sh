#!/usr/bin/env bash
# Rebuild every file in data/ from the two catalogue releases, write the manifest and run the tests.
# Usage (from any folder): scripts/run_all.sh GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ
# Requires Python 3.12 or later with scripts/requirements.txt, and Node.js 18 or later. The log goes to work/build.log.
set -euo pipefail
GEO=$(realpath "$1"); BIO=$(realpath "$2")
cd "$(dirname "$0")/.."
mkdir -p work
{
  (cd scripts && npm ci --no-audit --no-fund)
  node scripts/project_world.mjs
  python3 scripts/build_map_data.py "$GEO" "$BIO"
  python3 scripts/pack_map_data.py
  python3 scripts/build_footprints.py "$GEO" "$BIO"
  python3 scripts/build_search_index.py "$GEO" "$BIO"
  python3 scripts/write_manifest.py "$GEO" "$BIO"
  python3 scripts/stamp_version.py
  python3 scripts/check_squares.py "$GEO" "$BIO"
  node tests/test_search.mjs
} 2>&1 | tee work/build.log
