"""Screen the coordinates drawn on the map against the places that the entries name.

The places of an entry are those named in its title, keywords, description or DataCite place names (data/places):
its states, landforms, seas and ecoregions, or, if it names none of these, its countries. A drawn footprint (a box of
the geospatial release, a DataCite point or box of a biodiversity DOI, or a field box from
scripts/inputs/extra_sites.csv) that lies more than config.SCREEN_NEAR degrees from all of them is tested for the usual
errors of coordinate entry: latitude and longitude swapped, the sign of the longitude or of the latitude changed, or
both. When one of these readings puts the footprint in one of the places, the footprint is listed for reading. Parts
larger than config.SCREEN_MAX_SIDE degrees are not tested. Places are read from the place grid of the site.
A reader fills the column verdict: wrong (the coordinates do not give the place of the data), correct (the data come
from the drawn place, which the text names in passing or does not name), or unclear; and a short note. Verdicts already
in the file are kept for the same entry and part, so a rebuild keeps the reading; rows read as wrong are kept after
their parts are left off the map, and other rows that the screen no longer lists are dropped. A footprint read as
wrong is left off the map through scripts/inputs/known_issues.csv (whole entry) or scripts/inputs/wrong_parts.csv (one
part of an entry with several); the script stops with an error when a part read as wrong is still drawn.
Inputs:  the two catalogue releases (titles); data/map/fp.bin.gz; data/places/places.json, members.bin.gz and tiles.
Output:  scripts/checks/coordinate_screen.csv
Run:     python3 scripts/check_coordinates.py GEO_CSV BIO_CSV
"""
import csv
import gzip
import json
import sys
from collections import defaultdict

import numpy as np

from build_location_stats import entry_index, members
from common import ROOT, read_release
from config import PLACE_RES, PLACE_TILE, SCREEN_MARGIN, SCREEN_MAX_SIDE, SCREEN_NEAR

OUT = ROOT / "scripts/checks/coordinate_screen.csv"
FIELDS = ["entry_id", "part", "reading", "reading_part", "places", "title", "verdict", "note"]
NR, NC = int(180 / PLACE_RES), int(360 / PLACE_RES)
# readings of a box (w, s, e, n), in the order they are tried
READINGS = {
    "latitude and longitude swapped": lambda w, s, e, n: (s, w, n, e),
    "longitude sign": lambda w, s, e, n: (-e, s, -w, n),
    "latitude sign": lambda w, s, e, n: (w, -n, e, -s),
    "both signs": lambda w, s, e, n: (-e, -n, -w, -s),
    "swapped, longitude sign": lambda w, s, e, n: (-n, w, -s, e),
    "swapped, latitude sign": lambda w, s, e, n: (s, -e, n, -w),
    "swapped, both signs": lambda w, s, e, n: (-n, -e, -s, -w),
}


LAYERS = {"country": 0, "state": 1, "physical": 2, "marine": 3, "ecoregion": 4}


def grids(P):
    """The country, state, landform, sea and ecoregion layers of the place grid (place index + 1 in the first four,
    ecoregion index + 1 in the last; 0 where there is none)."""
    n = int(PLACE_TILE / PLACE_RES)
    out = np.zeros((5, NR, NC), dtype=np.uint16)
    for name in P["tiles"]:
        tx, ty = map(int, name.split("_"))
        block = np.frombuffer(gzip.decompress((ROOT / f"data/places/tiles/{name}.bin.gz").read_bytes()), dtype="<u2")
        block = block.reshape(-1, n, n)
        out[:, ty * n:(ty + 1) * n, tx * n:(tx + 1) * n] = block[:5]
    return out


def cells(G, w, s, e, n, pad):
    """Set of (layer, value) in a box widened by pad degrees; a box with w > e crosses the antimeridian."""
    s, n = max(-90.0, s - pad), min(90.0, n + pad)
    r0, r1 = int((90 - n) / PLACE_RES), min(NR - 1, int((90 - s) / PLACE_RES))
    width = (e - w) if w <= e else (e + 360 - w)
    w0, w1 = w - pad, w + width + pad
    if w1 - w0 >= 360:
        spans = [(0, NC - 1)]
    else:
        a = (w0 + 180) % 360
        b = a + (w1 - w0)
        spans = [(int(a / PLACE_RES), min(NC - 1, int(b / PLACE_RES)))] if b < 360 else \
                [(int(a / PLACE_RES), NC - 1), (0, min(NC - 1, int((b - 360) / PLACE_RES)))]
    out = set()
    for c0, c1 in spans:
        block = G[:, r0:r1 + 1, c0:c1 + 1]
        for k in range(block.shape[0]):
            out.update((k, int(v)) for v in np.unique(block[k]) if v)
    return out


def valid(w, s, e, n):
    return abs(s) <= 90 and abs(n) <= 90 and abs(w) <= 180 and abs(e) <= 180 and s <= n


def fmt(p):
    return " ".join(f"{v:.5f}".rstrip("0").rstrip(".") for v in p)


def main(geo_csv, bio_csv):
    P = json.load(open(ROOT / "data/places/places.json", encoding="utf-8"))
    f = {k: j for j, k in enumerate(P["fields"])}
    eco_index = {row[0]: k for k, row in enumerate(P["eco"])}
    names, keys = {}, {}                      # place index -> name; place index -> its (layer, value) cells
    for i, r in enumerate(P["places"]):
        kind = r[f["kind"]]
        names[i] = f"{r[f['name']]} ({kind})"
        if kind == "ecoregion":
            keys[i] = {(4, eco_index[x] + 1) for x in r[f["eco_ids"]] if x in eco_index}
        else:
            keys[i] = {(LAYERS[kind], i + 1)}
    kind_of = {i: r[f["kind"]] for i, r in enumerate(P["places"])}
    named = defaultdict(set)                  # entry index -> place indices named in its text
    for i, vals in enumerate(members(P)):
        for v in vals:
            if v & 7:
                named[v >> 4].add(i)
    G = grids(P)
    fp = np.frombuffer(gzip.decompress((ROOT / "data/map/fp.bin.gz").read_bytes()), dtype=[("c", "<i4", 4), ("i", "<u4")])
    parts = defaultdict(list)
    for c, i in zip(fp["c"], fp["i"]):
        parts[int(i)].append(tuple(round(float(v) / 1e5, 5) for v in c))
    hits = {}
    for i, ps in parts.items():
        want = named.get(i)
        if not want:
            continue
        specific = {p for p in want if kind_of[p] != "country"}
        target = specific or want
        vals = set().union(*(keys[p] for p in target))
        for w, s, e, n in ps:
            width = (e - w) if w <= e else (e + 360 - w)
            if max(width, n - s) > SCREEN_MAX_SIDE:
                continue
            if vals & cells(G, w, s, e, n, SCREEN_NEAR):
                continue
            for reading, fn in READINGS.items():
                v = fn(w, s, e, n)
                if not valid(*v) or v[0] > v[2]:
                    continue
                found = vals & cells(G, *v, SCREEN_MARGIN)
                if found:
                    hit = sorted({names[p] for p in target if keys[p] & found})
                    hits[(i, fmt((w, s, e, n)))] = (reading, fmt(v), "; ".join(hit))
                    break
    old = {}
    if OUT.exists():
        with open(OUT, newline="", encoding="utf-8") as f:
            old = {(r["entry_id"], r["part"]): r for r in csv.DictReader(f)}
    title = {}
    for name, path in (("geo", geo_csv), ("bio", bio_csv)):
        df = read_release(path, name, ["entry_id", "title"])
        title.update(zip(df["entry_id"], df["title"].fillna("")))
    listed = {(f"GDC{i:07d}" if i < 300_000 else f"BDC-{i - 300_000:06d}", part) for i, part in hits}
    rows = {k: r for k, r in old.items() if r["verdict"] == "wrong" or k in listed}
    for (i, part), (reading, vpart, places) in hits.items():
        eid = f"GDC{i:07d}" if i < 300_000 else f"BDC-{i - 300_000:06d}"
        r = old.get((eid, part), {})
        rows[(eid, part)] = {"entry_id": eid, "part": part, "reading": reading, "reading_part": vpart, "places": places,
                             "title": " ".join(str(title.get(eid, "")).split())[:160],
                             "verdict": r.get("verdict", ""), "note": r.get("note", "")}
    out = [rows[k] for k in sorted(rows, key=lambda k: (entry_index(k[0]), k[1]))]
    with open(OUT, "w", newline="", encoding="utf-8") as f:
        wr = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        wr.writeheader()
        wr.writerows(out)
    drawn = {(f"GDC{i:07d}" if i < 300_000 else f"BDC-{i - 300_000:06d}", fmt(p)) for i, ps in parts.items() for p in ps}
    still = [k for k, r in rows.items() if r["verdict"] == "wrong" and k in drawn]
    counts = defaultdict(int)
    for r in out:
        counts[r["verdict"] or "not read"] += 1
    print(f"coordinate screen: {len(hits)} parts listed now, {len(out)} rows in the file", dict(sorted(counts.items())))
    if still:
        sys.exit(f"parts read as wrong but still drawn: {still[:10]}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
