"""Towns and cities for naming the place of a click and for searching datasets that name it.

Input:   ne_10m_populated_places_simple.geojson (Natural Earth 1:10m populated places, version 5.1.2, public domain) in
         SRC_DIR (see scripts/fetch_place_sources.sh).
Output:  data/places/towns.json.gz   {"fields": [...], "towns": [[name, ascii name, first-level division, country,
                                      population, longitude, latitude, common], ...]}, largest population first;
                                      coordinates rounded to 0.001 degree; common is 1 for a name of one word that is
                                      also an English word (the word list of scripts/gazetteer.py) or has three letters
                                      or fewer, so that a search for it should also name the country.
Run:     python3 scripts/build_towns.py SRC_DIR
"""
import gzip
import json
import sys
from pathlib import Path

from gazetteer import COMMON_WORDS, strip_accents

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data/places/towns.json.gz"


def main(src):
    feats = json.load(open(Path(src) / "ne_10m_populated_places_simple.geojson", encoding="utf-8"))["features"]
    rows = []
    for f in feats:
        p = f["properties"]
        lon, lat = f["geometry"]["coordinates"][:2]
        ascii_name = p.get("nameascii") or p["name"]
        word = strip_accents(ascii_name).lower()
        common = int(" " not in word and (word in COMMON_WORDS or len(word) <= 3))
        rows.append([p["name"], ascii_name, p.get("adm1name") or "", p.get("adm0name") or "",
                     int(p.get("pop_max") or 0), round(lon, 3), round(lat, 3), common])
    rows.sort(key=lambda r: (-r[4], r[0], r[5], r[6]))
    meta = {"fields": ["name", "ascii", "division", "country", "population", "lon", "lat", "common"], "towns": rows}
    OUT.write_bytes(gzip.compress(json.dumps(meta, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0))
    print("towns", len(rows), "of which common words", sum(r[7] for r in rows))


if __name__ == "__main__":
    main(sys.argv[1])
