#!/usr/bin/env bash
# Download the place and plant sources of the build (scripts/inputs/place_sources.json), check their SHA-256 checksums
# and unpack the ecoregions and the World Checklist of Vascular Plants. A source whose first address now serves a
# newer release is taken from its archive address (fallback_urls), when there is one.
# Usage: scripts/fetch_place_sources.sh SRC_DIR
set -euo pipefail
SRC=$(realpath -m "$1"); mkdir -p "$SRC"
LIST="$(dirname "$0")/inputs/place_sources.json"
python3 - "$LIST" "$SRC" <<'PY'
import hashlib, json, sys, urllib.request
from pathlib import Path
sources, out = json.load(open(sys.argv[1])), Path(sys.argv[2])
for name, s in sources.items():
    path = out / name
    urls = [s["url"], *s.get("fallback_urls", [])]
    while True:
        if not path.exists():
            print("downloading", name, "from", urls[0], flush=True)
            try:
                urllib.request.urlretrieve(urls[0], path)
            except OSError as err:
                print(" ", err, flush=True)
        h = hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else ""
        if h == s["sha256"]:
            break
        urls.pop(0)
        if not urls:
            sys.exit(f"{name}: checksum {h} differs from {s['sha256']} (the source has changed; see place_sources.json)")
        path.unlink(missing_ok=True)       # a newer release at the first address: try the archived copy
print("all sources match their checksums")
PY
unzip -o -q "$SRC/Ecoregions2017.zip" -d "$SRC/eco"
unzip -o -q "$SRC/wcvp.zip" -d "$SRC/wcvp"
