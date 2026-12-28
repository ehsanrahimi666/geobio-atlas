"""Pack the map data into the files the website loads.

Inputs:  work/map/stats.json, grid.json and cells.json (scripts/build_map_data.py)
Outputs: data/map/grid_base.json (counts, cell labels, biodiversity keys and the list of the other parts),
         grid_theme*.json, grid_small*.json, cells_index.json, cells_records*.json and site.json. Large arrays are
         split into parts of at most about 850 KB; old parts are removed first.
Run:     python3 scripts/pack_map_data.py
"""
import json

from common import ROOT

D = ROOT / "work/map"
OUT = ROOT / "data/map"
SERIES_ITEMS = 1216542        # items of the 3,848 series entries: series_items.csv.gz of the geodata release 1.0.0 (README)

stats, grid, cells = (json.load(open(D / f"{f}.json")) for f in ["stats", "grid", "cells"])
for old in [*OUT.glob("grid_theme*.json"), *OUT.glob("grid_small*.json"), *OUT.glob("cells_records*.json")]:
    old.unlink()


def codes(values):
    u = sorted(set(values))
    return u, {v: i for i, v in enumerate(u)}


labels = grid["labels"]                                  # country, continent, water, sea, ocean of each cell
names, ni = codes(x[0] for x in labels if x[0])
waters, wi = codes(x[2] for x in labels if x[2])
continents, ki = codes(x[1] for x in labels if x[1])
g = {
    "res": grid["res"], "nc": grid["nc"], "nr": grid["nr"], "themes": grid["themes"],
    "total": grid["total"], "core": grid["core"], "theme": [grid["theme"][t] for t in grid["themes"]],
    "small": grid["small"], "small_cells": grid["small_cells"], "n_small": grid["n_small"], "n_boxed": grid["n_boxed"],
    "theme_small": [grid["theme_small"][t] for t in grid["themes"]],
    "names": names, "waters": waters, "continents": continents,
    "cc": [ni[x[0]] if x[0] else -1 for x in labels],    # country of a land cell
    "wa": [wi[x[2]] if x[2] else -1 for x in labels],    # marine area of a water cell
    "ct": [ki[x[1]] if x[1] else -1 for x in labels],    # continent of a land cell
    "key": grid["key"], "keys": [k["regions"] for k in grid["bio_keys"]],
}

recs = cells["records"]          # id,title,host,year,themes,types,resolution,period,licence,access,link,bbox,class,core
hosts, hi = codes(r[2] for r in recs)
resl, ri = codes(r[6] for r in recs)
lics, li = codes(r[8] for r in recs)
accs, aci = codes(r[9] for r in recs)
clss, ci = codes(r[12] for r in recs)


def link(u):
    return "d:" + u[16:] if u.startswith("https://doi.org/") else u


c = {
    "hosts": hosts, "resolution": resl, "licence": lics, "access": accs, "class": clss,
    "geo_types": cells["geo_types"],
    "records": [[int(r[0][3:]), r[1][:100], hi[r[2]], r[3], r[4], r[5], ri[r[6]], r[7], li[r[8]], aci[r[9]],
                 link(r[10]), [round(x, 1) for x in r[11]], ci[r[12]]] for r in recs],
    "local": cells["local"], "regional": cells["regional"],
}
site = {
    "stats": stats, "series_items": SERIES_ITEMS, "pathogens": stats["bio"]["pathogens_parasites"],
    "bio_keys": grid["bio_keys"], "bio_global": grid["bio_global"], "bio_no_region": grid["bio_no_region"],
    "bio_groups": grid["bio_groups"], "bio_types": grid["bio_types"],
    "geo_global": grid["geo_global"], "geo_region_nobox": grid["geo_region_nobox"], "themes": grid["themes"],
}


def dump(obj, name):
    with open(OUT / f"{name}.json", "w") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def parts(seq, limit=850_000):
    out, cur, size = [], [], 2
    for x in seq:
        n = len(json.dumps(x, ensure_ascii=False, separators=(",", ":"))) + 1
        if cur and size + n > limit:
            out.append(cur)
            cur, size = [], 2
        cur.append(x)
        size += n
    return out + [cur]


tp, sp, rp = parts(g["theme"]), parts(g["theme_small"]), parts(c["records"])
g["parts"] = {"theme": [f"grid_theme{i + 1}" for i in range(len(tp))], "small": [f"grid_small{i + 1}" for i in range(len(sp))],
              "records": [f"cells_records{i + 1}" for i in range(len(rp))]}
dump({k: v for k, v in g.items() if k not in ("theme", "theme_small")}, "grid_base")
for name, ps in [("theme", tp), ("small", sp), ("records", rp)]:
    for fname, p in zip(g["parts"][name], ps):
        dump(p, fname)
dump({k: v for k, v in c.items() if k != "records"}, "cells_index")
dump(site, "site")
print("land cells", sum(1 for x in g["cc"] if x >= 0), "water cells", sum(1 for x in g["wa"] if x >= 0),
      "cells without a biodiversity key", sum(1 for x in g["key"] if x < 0), "countries", len(names),
      "parts", {k: len(v) for k, v in g["parts"].items()})
