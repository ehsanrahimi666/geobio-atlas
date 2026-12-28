"""Recount datasets in a fixed set of map squares straight from the release CSV, for tests/test_search.mjs.

The website counts footprints in squares with a difference array over a spatial index (assets/js/fp.js). This script
counts the same squares by testing every footprint against every square, with the squares and overlaps defined
geometrically in whole units of 1e-5 degree (the units of data/map/fp.bin.gz): column i covers longitudes
[-180 + i*b, -180 + (i+1)*b), row j covers latitudes (90 - (j+1)*b, 90 - j*b]; a box overlaps a square when the
overlap has a positive length in both directions, a point or line counts when it lies inside, and longitude 180 or
latitude -90 belong to the last column or row. An entry with several footprints counts once in a square. Footprints
follow the rules of scripts/build_footprints.py (its datacite_parts reads the DataCite points and boxes); the single
wrong parts of scripts/inputs/wrong_parts.csv are read here with the csv module and left out.
Inputs:  the two catalogue releases (paths as arguments), scripts/inputs/datacite_geo.jsonl.gz, extra_sites.csv and
         wrong_parts.csv.
Output:  tests/expected_squares.json
Run:     python3 scripts/check_squares.py GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ
"""
import csv
import gzip
import json
import sys

import numpy as np
import pandas as pd

from build_footprints import datacite_parts, entry_index
from common import NOT_DRAWN, ROOT, boxes, flags, read_release, shared_pairs
from config import SQUARE_CAP

PLACES = [(8.5, 47.3), (-60.0, -3.0), (151.2, -33.9), (179.9, -17.0), (-179.9, 65.0), (0.0, -89.9), (37.6, 55.75),
          (-122.4, 37.8), (25.0, 0.0), (-70.0, -33.4), (12.5, 78.2), (-3.7, 40.4), (8.2, 54.2), (-62.0, -38.5), (-123.1, 44.7)]
SIZES = [5, 2, 0.5, 0.1, 0.025, 0.0025]
# DataCite points (west = east, south = north) and boxes: a site, a placeholder, a corner of the map, a longitude in
# 0..360, global, a band of all longitudes, a narrow box across the antimeridian, a wide one, a near-global box with a
# gap at the antimeridian and one without, values all -1, 0 or 1, a box of zero width on the antimeridian, a box in
# 0..360
DC_CASES = [(10.5, 50.2, 10.5, 50.2), (0, 0, 0, 0), (180, 90, 180, 90), (190, 10, 190, 10), (-180, -90, 180, 90),
            (-180, 10, 180, 20), (170, -20, -170, -10), (10, 0, -170, 5), (-176.5, 60, 149.23, 70),
            (-179.5, 60, 179.0, 70), (1, -1, 1, 0), (180, 10, 180, 20), (200, 10, 210, 20)]
# squares counted also with the size cap of the map (capSide in assets/js/fp.js): footprints of at most SQUARE_CAP[0]
# squares and at most SQUARE_CAP[1] degrees a side
CAPS = {z: min(SQUARE_CAP[1], SQUARE_CAP[0] * z) for z in (2, 0.1, 0.025, 0.0025)}


def main(geo_csv, bio_csv):
    geo = read_release(geo_csv, "geo", ["entry_id", "doi", "member_dois", "extent", "region_basis", "host", "west", "south",
                                        "east", "north"])
    bio = read_release(bio_csv, "bio", ["entry_id", "doi", "member_dois", "known_issue", "extent"])
    bx = boxes(geo)
    flagged = flags(geo, bio, bx)
    wrong = geo["entry_id"].map(lambda e: bool(flagged.get(e, (frozenset(),))[0] & NOT_DRAWN)).to_numpy()
    keep = bx["use"].to_numpy() & ~wrong
    b = bx[keep]
    boxes_ = [(entry_index(eid), w, s, e, n) for eid, w, s, e, n in zip(geo.loc[keep, "entry_id"], b["w"], b["s"], b["e"], b["n"])]
    # biodiversity entries: DataCite points and boxes, as build_footprints.py, and the extra field sites
    drawn = {i for i, *_ in boxes_}
    twin_drawn = {entry_index(bb) for bb, gg in shared_pairs(geo, bio) if entry_index(gg) in drawn}
    by_doi = {}
    for eid, d in zip(bio["entry_id"], bio["doi"]):
        if isinstance(d, str):
            by_doi.setdefault(d.strip().lower(), []).append(eid)
    skip = set(bio.loc[bio["extent"] == "global", "entry_id"]) | set(bio.loc[bio["known_issue"].notna(), "entry_id"])
    skip |= {e for e, (kinds, _) in flagged.items() if e.startswith("BDC") and kinds & NOT_DRAWN}
    bad = set()
    with open(ROOT / "scripts/inputs/wrong_parts.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            bad.add((r["entry_id"], *(round(float(r[k]), 5) for k in ("west", "south", "east", "north"))))
    with gzip.open(ROOT / "scripts/inputs/datacite_geo.jsonl.gz", "rt") as f:
        for line in f:
            r = json.loads(line)
            parts, _ = datacite_parts(r.get("geolocations") or [])
            for eid in by_doi.get(r["doi"].lower(), []) if parts else []:
                if entry_index(eid) in twin_drawn or eid in skip:
                    continue
                boxes_ += [(entry_index(eid), *p) for p in parts if (eid, *p) not in bad]
    extra = pd.read_csv(ROOT / "scripts/inputs/extra_sites.csv")
    boxes_ += [(entry_index(eid), w, s, e, n) for eid, w, s, e, n in extra[["entry_id", "west", "south", "east", "north"]].to_numpy()]
    ids = np.array([x[0] for x in boxes_], dtype=np.int64)
    w, s, e, n = (np.round(np.array([x[k] for x in boxes_], dtype=float) * 1e5).astype(np.int64) for k in (1, 2, 3, 4))   # 1e-5 degree
    cross = w > e
    side = np.maximum(np.where(cross, e + 36_000_000 - w, e - w), n - s) / 1e5
    parts = [(w[k], s[k], 18_000_000, n[k], side[k], ids[k]) for k in range(len(w)) if cross[k]]
    parts += [(-18_000_000, s[k], e[k], n[k], side[k], ids[k]) for k in range(len(w)) if cross[k]]
    parts += [(w[k], s[k], e[k], n[k], side[k], ids[k]) for k in range(len(w)) if not cross[k]]
    P = np.array(parts, dtype=object)
    x0, y0, x1, y1 = (P[:, k].astype(np.int64) for k in range(4))
    sd = P[:, 4].astype(float)
    ent = P[:, 5].astype(np.int64)
    out = []
    for size in SIZES:
        u = round(size * 1e5)
        ncol, nrow = 36_000_000 // u, 18_000_000 // u
        for lon, lat in PLACES:
            i = min(ncol - 1, (round(lon * 1e5) + 18_000_000) // u)
            j = min(nrow - 1, (9_000_000 - round(lat * 1e5)) // u)
            L, R, T = -18_000_000 + i * u, -18_000_000 + (i + 1) * u, 9_000_000 - j * u
            B = T - u
            lastc, lastr = i == ncol - 1, j == nrow - 1
            hx = np.where(x1 > x0, (x0 < R) & (x1 > L), (x0 >= L) & ((x0 < R) | (lastc & (x0 == R))))
            hy = np.where(y1 > y0, (y0 < T) & (y1 > B), ((y0 > B) | (lastr & (y0 == B))) & (y0 <= T))
            for cap in [None, CAPS.get(size)] if size in CAPS else [None]:
                m = hx & hy if cap is None else hx & hy & (sd <= cap)
                out.append({"b": size, "i": i, "j": j, **({} if cap is None else {"cap": cap}), "n": int(len(set(ent[m].tolist())))})
    # the rules of datacite_parts on cases, for the same rules in the browser (dcUsable in assets/js/fp.js)
    cases = []
    for w, s_, e, n in DC_CASES:
        loc = ({"geolocationPoint": {"pointLongitude": w, "pointLatitude": s_}} if (w == e and s_ == n) else
               {"geolocationBox": {"westBoundLongitude": w, "southBoundLatitude": s_, "eastBoundLongitude": e,
                                   "northBoundLatitude": n}})
        cases.append({"in": [w, s_, e, n], "parts": datacite_parts([loc])[0]})
    with open(ROOT / "tests/expected_squares.json", "w") as f:
        json.dump({"source": "scripts/check_squares.py", "squares": out, "datacite_cases": cases}, f, indent=0)
    print("squares", len(out), "footprint parts", len(P), "entries", len(set(ent.tolist())), "largest count", max(x["n"] for x in out))


if __name__ == "__main__":
    main(*sys.argv[1:3])
