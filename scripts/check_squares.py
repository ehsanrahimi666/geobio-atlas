"""Recount datasets in a fixed set of map squares straight from the release CSV, for tests/test_search.mjs.

The website counts footprints in squares with a difference array over a spatial index (assets/js/fp.js). This script
counts the same squares by testing every footprint against every square, with the squares and overlaps defined
geometrically in whole units of 1e-5 degree (the units of data/map/fp.bin.gz): column i covers longitudes
[-180 + i*b, -180 + (i+1)*b), row j covers latitudes (90 - (j+1)*b, 90 - j*b]; a box overlaps a square when the
overlap has a positive length in both directions, a point or line counts when it lies inside, and longitude 180 or
latitude -90 belong to the last column or row. Footprints follow the rules of scripts/build_footprints.py.
Inputs:  the two catalogue releases (paths as arguments).
Output:  tests/expected_squares.json
Run:     python3 scripts/check_squares.py GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ
"""
import json
import sys

import numpy as np

from common import NOT_DRAWN, ROOT, boxes, flags, read_release

PLACES = [(8.5, 47.3), (-60.0, -3.0), (151.2, -33.9), (179.9, -17.0), (-179.9, 65.0), (0.0, -89.9), (37.6, 55.75),
          (-122.4, 37.8), (25.0, 0.0), (-70.0, -33.4), (12.5, 78.2), (-3.7, 40.4)]
SIZES = [5, 2, 0.5, 0.1, 0.025, 0.0025]
CAPS = {2: 10, 0.1: 1.6, 0.025: 0.4, 0.0025: 0.04}       # capSide in assets/js/fp.js: 16 squares, at most 10 degrees


def main(geo_csv, bio_csv):
    geo = read_release(geo_csv, "geo", ["entry_id", "doi", "member_dois", "extent", "west", "south", "east", "north"])
    bio = read_release(bio_csv, "bio", ["entry_id", "doi", "member_dois", "known_issue"])
    bx = boxes(geo)
    flagged = flags(geo, bio, bx)
    wrong = geo["entry_id"].map(lambda e: flagged.get(e, ("",))[0] in NOT_DRAWN).to_numpy()
    b = bx[bx["use"].to_numpy() & ~wrong]
    cross = b["cross"].to_numpy()
    w, s, e, n = (np.round(b[k].to_numpy() * 1e5).astype(np.int64) for k in ("w", "s", "e", "n"))   # 1e-5 degree
    side = np.maximum(np.where(cross, e + 36_000_000 - w, e - w), n - s) / 1e5
    parts = [(w[k], s[k], 18_000_000, n[k], side[k]) for k in range(len(w)) if cross[k]]
    parts += [(-18_000_000, s[k], e[k], n[k], side[k]) for k in range(len(w)) if cross[k]]
    parts += [(w[k], s[k], e[k], n[k], side[k]) for k in range(len(w)) if not cross[k]]
    P = np.array(parts, dtype=object)
    x0, y0, x1, y1 = (P[:, k].astype(np.int64) for k in range(4))
    sd = P[:, 4].astype(float)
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
                out.append({"b": size, "i": i, "j": j, **({} if cap is None else {"cap": cap}), "n": int(m.sum())})
    with open(ROOT / "tests/expected_squares.json", "w") as f:
        json.dump({"source": "scripts/check_squares.py", "squares": out}, f, indent=0)
    print("squares", len(out), "footprint parts", len(P), "largest count", max(x["n"] for x in out))


if __name__ == "__main__":
    main(*sys.argv[1:3])
