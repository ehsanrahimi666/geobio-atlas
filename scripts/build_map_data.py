"""Build the map data of GeoBio Atlas: the counts quoted on the site, the cell labels and the biodiversity regions.

Inputs:  catalogue.csv.gz of the geodata catalogue 1.0.0 and of the biodiversity catalogue 1.0.1 (paths on the command
         line, checked against the release checksums); README.md and MANIFEST.csv of the geodata release, in the folder
         of its catalogue (the number of series items, which the README states); work/cell_labels.json from
         scripts/project_world.mjs; scripts/inputs/known_issues.csv and wrong_parts.csv.
Outputs: work/map/stats.json and grid.json, packed into data/map/ by scripts/pack_map_data.py.
Regions: each 2-degree cell carries its land or water label and a biodiversity key: its continent, or its sea and
         ocean, with the counts of the biodiversity entries that name any of them (global entries counted apart).
         The footprints of geospatial entries are written by scripts/build_footprints.py.
Run:     python3 scripts/build_map_data.py GEO_CSV BIO_CSV
"""
import csv
import hashlib
import json
import re
import sys
from pathlib import Path

import pandas as pd

from common import NC, NR, RES, ROOT, boxes, flags, items, read_release

OUT = ROOT / "work/map"

geo = read_release(sys.argv[1], "geo")
bio = read_release(sys.argv[2], "bio")
OUT.mkdir(parents=True, exist_ok=True)


def num(s):
    return pd.to_numeric(s, errors="coerce")


def series_items(geo_csv):
    """Items of the series entries (rows of series_items.csv.gz), as the README of the geodata release states; the
    README and the catalogue are checked against the MD5 sums of the release MANIFEST.csv."""
    folder = Path(geo_csv).resolve().parent
    with open(folder / "MANIFEST.csv", newline="", encoding="utf-8") as f:
        md5 = {r["file"]: r["md5"] for r in csv.DictReader(f)}
    for name in ("README.md", Path(geo_csv).name):
        if hashlib.md5((folder / name).read_bytes()).hexdigest() != md5.get(name):
            sys.exit(f"{folder / name}: checksum differs from MANIFEST.csv of the release")
    m = re.search(r"series_items\.csv\.gz: the ([\d,]+) items", (folder / "README.md").read_text(encoding="utf-8"))
    if not m:
        sys.exit("README.md of the geodata release does not state the number of series items")
    return int(m.group(1).replace(",", ""))


def years(df):
    """Entries per publication year from 2000 and before 2000; years flagged as implausible by the release
    (year_flag) and missing years are counted apart."""
    y = num(df["year"])
    odd = (df["year_flag"] == "implausible year").to_numpy()
    ok = y.notna().to_numpy() & ~odd
    h = y[ok & (y >= 2000).to_numpy()].astype(int).value_counts().sort_index()
    return {"before_2000": int((ok & (y < 2000).to_numpy()).sum()), "by_year": {int(k): int(v) for k, v in h.items()},
            "implausible": int(odd.sum()), "missing": int(y.isna().sum())}


def vc(df, col, n=None, multi=True):
    s = df[col].dropna()
    s = s.str.split(";").explode().str.strip() if multi else s
    v = s.value_counts()
    return {k: int(x) for k, x in (v.head(n) if n else v).items()}


# ---------------------------------------------------------------- boxes and known problems
bx = boxes(geo)
flag = flags(geo, bio, bx)

# ---------------------------------------------------------------- stats
geo_core = geo["core"] == "True"
bio_core = bio["core"] == "True"
bio_global = bio["extent"] == "global"
# entries whose data type 'pathogens_parasites' has no pathogen term in title or description (the term came from
# subjects, sometimes from a species epithet such as 'parasiticus'; known issue of release 1.0.1)
PATHOGEN_TERM = r"\b(?:pathogens?|virus\w*|parasit\w*|diseases?|infections?)\b"
has_pp = bio["data_types"].fillna("").str.contains(r"(?:^|;)pathogens_parasites(?:;|$)", regex=True)
pp_text = (bio["title"].fillna("") + " " + bio["description"].fillna("")).str.contains(PATHOGEN_TERM, case=False, regex=True)
stats = {
    "geo": {
        "entries": len(geo), "core": int(geo_core.sum()),
        "record_class": vc(geo, "record_class", multi=False),
        "extent": vc(geo, "extent", multi=False),
        "themes": vc(geo, "themes"), "data_types": vc(geo, "data_types"),
        "data_kind": vc(geo, "data_kind", multi=False),
        "resolution_class": vc(geo, "resolution_class", multi=False),
        "licence": vc(geo, "licence_class", multi=False), "access": vc(geo, "access_route", multi=False),
        "sources": vc(geo, "sources"), "hosts": vc(geo, "host", 15, multi=False),
        "with_bbox": int(bx["has_box"].sum()), "placeholder_boxes": int(bx["placeholder"].sum()),
        "wide_crossing_boxes": int(bx["wide_crossing"].sum()),
        "in_bio": int((geo["in_biodiversity_catalogue"] == "True").sum()),
        "years": years(geo),
        "series_items": series_items(sys.argv[1]),
    },
    "bio": {
        "entries": len(bio), "core": int(bio_core.sum()), "global": int(bio_global.sum()),
        "tier": vc(bio, "tier", multi=False), "record_class": vc(bio, "record_class", multi=False),
        "groups": vc(bio, "groups"), "data_types": vc(bio, "data_types"), "realms": vc(bio, "realms"),
        "extent": vc(bio, "extent", multi=False), "regions": vc(bio, "regions"),
        "no_region": int(bio["regions"].isna().sum()), "with_region": int(bio["regions"].notna().sum()),
        "with_region_non_global": int((bio["regions"].notna() & ~bio_global).sum()),
        "licence": vc(bio, "licence_class", multi=False), "access": vc(bio, "access_route", multi=False),
        "repositories": vc(bio, "repository", 15, multi=False), "years": years(bio),
        "pathogens_parasites": {"n": int(has_pp.sum()), "no_term": int((has_pp & ~pp_text).sum())},
    },
    "flagged": {k: sum(1 for v in flag.values() if k in v[0]) for k in sorted({x for v in flag.values() for x in v[0]})},
}
THEMES = list(stats["geo"]["themes"].keys())

# ---------------------------------------------------------------- cell labels and biodiversity keys
lab = json.load(open(ROOT / "work/cell_labels.json"))
assert lab["res"] == RES and len(lab["cells"]) == NR * NC


def cell_key(c):
    """Regions of the biodiversity catalogue that a cell belongs to: its continent, or its sea and ocean."""
    country, continent, _, sea, ocean = c
    if country:
        return (continent,) if continent else ()
    k = tuple(x for x in (sea, ocean) if x)
    return k + ("Antarctic Ocean",) if "Southern Ocean" in k else k


cell_keys = [cell_key(c) for c in lab["cells"]]
keys = sorted({k for k in cell_keys if k})
key_index = {k: i for i, k in enumerate(keys)}
BGROUPS = list(stats["bio"]["groups"].keys())
BTYPES = list(stats["bio"]["data_types"].keys())
bio_sets = bio["regions"].map(lambda v: set(items(v)))


def bio_block(df):
    g = df["groups"].str.split(";").explode().value_counts()
    t = df["data_types"].str.split(";").explode().value_counts()
    return {"n": len(df), "core": int((df["core"] == "True").sum()),
            "groups": [int(g.get(x, 0)) for x in BGROUPS], "types": [int(t.get(x, 0)) for x in BTYPES]}


bio_keys = []
for k in keys:
    m = ~bio_global & bio_sets.map(lambda s: bool(s & set(k)))
    bio_keys.append({"regions": list(k), **bio_block(bio[m])})
on_map = set().union(*map(set, keys))
off_map = sorted({x for s in bio_sets for x in s} - on_map)
assert not off_map, f"regions of the biodiversity catalogue on no cell: {off_map}"

# geospatial entries that are not drawn but name a continent or 'oceans' (global entries counted apart)
gnb = geo[~bx["use"].to_numpy() & (geo["extent"] != "global").to_numpy() & geo["regions"].notna()]
geo_by_region_nobox = {r: len(d) for r, d in gnb.assign(region=gnb["regions"].map(items)).explode("region").groupby("region")}
gth = geo[geo["extent"] == "global"]["themes"].str.split(";").explode().value_counts()

grid = {
    "res": RES, "nc": NC, "nr": NR, "themes": THEMES, "bio_groups": BGROUPS, "bio_types": BTYPES,
    "labels": lab["cells"], "key": [key_index.get(k, -1) for k in cell_keys],
    "geo_global": {"n": int((geo["extent"] == "global").sum()), "themes": [int(gth.get(t, 0)) for t in THEMES]},
    "geo_region_nobox": geo_by_region_nobox,
    "bio_keys": bio_keys,
    "bio_global": bio_block(bio[bio_global]),
    "bio_no_region": int(bio["regions"].isna().sum()),
}

for name, obj in [("stats", stats), ("grid", grid)]:
    with open(OUT / f"{name}.json", "w") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"), default=str)
print("geo boxes", int(bx["use"].sum()), "placeholder boxes", int(bx["placeholder"].sum()), "biodiversity keys", len(keys),
      "flagged", stats["flagged"])
