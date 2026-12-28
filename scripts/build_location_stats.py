"""How the entries are placed: by coordinates, by the places they name, by a continent, sea or ocean only, as global,
or not at all; the places named most; how often coordinates and named countries agree; and the result of the read
sample of place-name matches. Counts for the dashboard and the About page.

Classes, each entry in the first that applies: coordinates (a footprint of its own, or the drawn geospatial entry with
the same DOI); global; named place (a country, state, landform, sea or ecoregion named in its title, keywords,
description or DataCite record); region only (a continent, sea or ocean of the regions layer of the map in its regions,
unless it is a geospatial entry whose regions were derived from a box that is left out as wrong or a placeholder);
unplaced (also the entries whose only region is the general "oceans" of the geospatial release, which the map has no
region for).
Inputs:  the two catalogue releases; data/map/fp.bin.gz and twins.bin.gz (build_footprints.py); data/places/places.json
         and members.bin.gz (build_places.py); data/plants/meta.json (build_plants.py); work/map/grid.json, the region
         names of the regions layer (build_map_data.py);
         SRC_DIR/ne_10m_admin_0_countries.geojson; scripts/checks/place_precision.csv (check_place_precision.py) and
         coordinate_screen.csv (check_coordinates.py).
Outputs: work/map/located.json, merged into data/map/site.json by scripts/pack_map_data.py, and
         data/map/region_only.bin.gz, the entry indices (uint32, sorted) of the class region only.
Run:     python3 scripts/build_location_stats.py GEO_CSV BIO_CSV SRC_DIR
"""
import csv
import gzip
import json
import sys
from collections import Counter, defaultdict

import numpy as np
from shapely.geometry import Point, box as sbox, shape
from shapely.ops import unary_union
from shapely.prepared import prep

from common import BOX_FLAGS, ROOT, boxes, flags, items, read_release
from config import AGREEMENT_NEAR, SCREEN_NEAR

BIO_OFF = 300_000


def entry_index(eid):
    return int(eid[3:]) if eid.startswith("GDC") else BIO_OFF + int(eid[4:])


def members(P):
    b = gzip.decompress((ROOT / "data/places/members.bin.gz").read_bytes())
    pos, out = 0, []
    for _ in P["places"]:
        cnt = int.from_bytes(b[pos:pos + 4], "little")
        pos += 4
        prev, vals = 0, []
        for _ in range(cnt):
            v = sh = 0
            while True:
                c = b[pos]
                pos += 1
                v |= (c & 0x7F) << sh
                sh += 7
                if not c & 0x80:
                    break
            prev += v
            vals.append(prev)
        out.append(vals)
    return out


def footprint_shapes(fp):
    """Shapes of the footprints of each entry (a box across the antimeridian as two boxes)."""
    out = defaultdict(list)
    for (w, s, e, n), i in zip(fp["c"] / 1e5, fp["i"]):
        if w == e and s == n:
            out[int(i)].append(Point(w, s))
        elif w > e:
            out[int(i)] += [sbox(w, s, 180, n), sbox(-180, s, e, n)]
        else:
            out[int(i)].append(sbox(w, s, e, n))
    return out


def agreement(shapes, twin_of, countries_named, src):
    """Entries with coordinates and a named country: how many have a footprint that touches a named country, and of
    the others how many lie within AGREEMENT_NEAR degrees of one."""
    feats = json.load(open(src + "/ne_10m_admin_0_countries.geojson", encoding="utf-8"))["features"]
    by_a3 = defaultdict(list)
    for f in feats:
        by_a3[f["properties"]["ADM0_A3"]].append(shape(f["geometry"]).buffer(0))
    geom = {a3: unary_union(g) for a3, g in by_a3.items()}
    prepared = {a3: prep(g) for a3, g in geom.items()}
    n = touch = near = 0
    for i, a3s in countries_named.items():
        parts = shapes.get(i) or [p for g in twin_of.get(i, []) for p in shapes.get(g, [])]
        a3s = [a for a in a3s if a in geom]
        if not parts or not a3s:
            continue
        n += 1
        if any(prepared[a].intersects(p) for a in a3s for p in parts):
            touch += 1
        elif min(geom[a].distance(p) for a in a3s for p in parts) <= AGREEMENT_NEAR:
            near += 1
    return {"entries": n, "touch": touch, "within_1_degree": near, "near_degrees": AGREEMENT_NEAR}


def precision():
    """Verdicts of the read sample of place-name matches (scripts/checks/place_precision.csv)."""
    path = ROOT / "scripts/checks/place_precision.csv"
    if not path.exists():
        return None
    v = Counter(r["verdict"] for r in csv.DictReader(open(path, encoding="utf-8")) if r["verdict"])
    return {"read": sum(v.values()), "correct": v.get("correct", 0), "wrong": v.get("wrong", 0), "unclear": v.get("unclear", 0)}


def screen():
    """Readings of the screen of drawn coordinates (scripts/checks/coordinate_screen.csv): parts listed, and how many
    were read as wrong, correct and unclear; entries with a part read as wrong."""
    path = ROOT / "scripts/checks/coordinate_screen.csv"
    if not path.exists():
        return None
    rows = list(csv.DictReader(open(path, encoding="utf-8")))
    v = Counter(r["verdict"] for r in rows)
    return {"listed": len(rows), "wrong": v.get("wrong", 0), "correct": v.get("correct", 0),
            "unclear": v.get("unclear", 0), "entries_wrong": len({r["entry_id"] for r in rows if r["verdict"] == "wrong"}),
            "near_degrees": SCREEN_NEAR}


def main(geo_csv, bio_csv, src):
    geo = read_release(geo_csv, "geo", ["entry_id", "extent", "regions", "region_basis", "host", "doi", "member_dois", "west",
                                        "south", "east", "north"])
    bio = read_release(bio_csv, "bio", ["entry_id", "extent", "regions", "doi", "member_dois", "known_issue"])
    fp = np.frombuffer(gzip.decompress((ROOT / "data/map/fp.bin.gz").read_bytes()), dtype=[("c", "<i4", 4), ("i", "<u4")])
    tw = np.frombuffer(gzip.decompress((ROOT / "data/map/twins.bin.gz").read_bytes()), dtype="<u4").reshape(-1, 2)
    drawn = set(fp["i"].tolist())
    twin_of = defaultdict(list)
    for b, g in tw:
        if int(g) in drawn:
            twin_of[int(b)].append(int(g))
    on_map = drawn | set(twin_of)
    flagged = flags(geo, bio, boxes(geo))
    from_box = set(geo.loc[geo["region_basis"] == "coordinates", "entry_id"])
    bad_box = {entry_index(e) for e, (kinds, _) in flagged.items() if e in from_box and kinds & BOX_FLAGS}
    grid = json.load(open(ROOT / "work/map/grid.json", encoding="utf-8"))
    map_regions = {r for k in grid["bio_keys"] for r in k["regions"]}
    rows = [(entry_index(e), x, r) for df in (geo, bio) for e, x, r in zip(df["entry_id"], df["extent"], df["regions"])]
    glob = {i for i, x, _ in rows if x == "global"}
    P = json.load(open(ROOT / "data/places/places.json", encoding="utf-8"))
    M = members(P)
    named = set()
    by_place = Counter()
    countries_named = defaultdict(set)
    for (key, name, kind, a3, *_), vals in zip(P["places"], M):
        ents = {v >> 4 for v in vals if v & 7}
        if kind == "country":
            for i in ents & on_map:
                countries_named[i].add(a3)
        ents = ents - on_map - glob
        named |= ents
        by_place[(kind, name)] += len(ents)
    region_only = sorted(i for i, x, r in rows if i not in on_map and i not in glob and i not in named
                         and i not in bad_box and any(x in map_regions for x in items(r)))
    out = {"coordinates": len(on_map), "named_only": len(named), "region_only": len(region_only),
           "global": len(glob - on_map)}
    out["unplaced"] = len(rows) - sum(out.values())
    (ROOT / "data/map/region_only.bin.gz").write_bytes(gzip.compress(np.array(region_only, dtype="<u4").tobytes(), 9, mtime=0))
    out["agreement"] = agreement(footprint_shapes(fp), twin_of, countries_named, src)
    out["precision"] = precision()
    out["screen"] = screen()
    out["countries"] = {n: c for (k, n), c in by_place.most_common() if k == "country" and c}
    out["regions_named"] = dict(list({n: c for (k, n), c in by_place.most_common() if k in ("physical", "marine", "ecoregion") and c}.items())[:60])
    plants = json.load(open(ROOT / "data/plants/meta.json"))
    out["plants"] = {"species": plants["species"], "areas": len(plants["areas"])}
    (ROOT / "work/map").mkdir(parents=True, exist_ok=True)
    with open(ROOT / "work/map/located.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print({k: v for k, v in out.items() if not isinstance(v, dict)})


if __name__ == "__main__":
    main(*sys.argv[1:4])
