"""Pack the map data into the files the website loads.

Inputs:  work/map/stats.json and grid.json (scripts/build_map_data.py), work/map/located.json
         (scripts/build_location_stats.py)
Outputs: data/map/labels.json  country, continent, sea or ocean of each 2-degree cell, and the biodiversity region
                               key of each cell (the regions layer and the place names of the side panel);
         data/map/site.json    counts quoted on the site and the biodiversity entries per region key.
Run:     python3 scripts/pack_map_data.py
"""
import json

from common import ROOT

D = ROOT / "work/map"
OUT = ROOT / "data/map"

stats, grid = (json.load(open(D / f"{f}.json")) for f in ["stats", "grid"])


def codes(values):
    u = sorted(set(values))
    return u, {v: i for i, v in enumerate(u)}


labels = grid["labels"]                                  # country, continent, water, sea, ocean of each cell
names, ni = codes(x[0] for x in labels if x[0])
waters, wi = codes(x[2] for x in labels if x[2])
continents, ki = codes(x[1] for x in labels if x[1])
g = {
    "res": grid["res"], "nc": grid["nc"], "nr": grid["nr"],
    "names": names, "waters": waters, "continents": continents,
    "cc": [ni[x[0]] if x[0] else -1 for x in labels],    # country of a land cell
    "wa": [wi[x[2]] if x[2] else -1 for x in labels],    # marine area of a water cell
    "ct": [ki[x[1]] if x[1] else -1 for x in labels],    # continent of a land cell
    "key": grid["key"], "keys": [k["regions"] for k in grid["bio_keys"]],
}
site = {
    "stats": stats, "series_items": stats["geo"]["series_items"], "pathogens": stats["bio"]["pathogens_parasites"],
    "bio_keys": grid["bio_keys"], "bio_global": grid["bio_global"], "bio_no_region": grid["bio_no_region"],
    "bio_groups": grid["bio_groups"], "bio_types": grid["bio_types"],
    "geo_global": grid["geo_global"], "geo_region_nobox": grid["geo_region_nobox"], "themes": grid["themes"],
}
located = json.load(open(D / "located.json", encoding="utf-8"))
site["located"] = {k: v for k, v in located.items() if k != "plants"}
site["places_named"] = located["named_only"]
site["plants"] = located["plants"]


def dump(obj, name):
    with open(OUT / f"{name}.json", "w") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


dump(g, "labels")
dump(site, "site")
print("land cells", sum(1 for x in g["cc"] if x >= 0), "water cells", sum(1 for x in g["wa"] if x >= 0),
      "cells without a biodiversity key", sum(1 for x in g["key"] if x < 0), "countries", len(names),
      "region keys", len(g["keys"]))
