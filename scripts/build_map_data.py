"""Build the map data of GeoBio Atlas: the 2-degree grid, the cell labels, the entries listed per cell and the counts.

Inputs:  catalogue.csv.gz of the geodata catalogue 1.0.0 and of the biodiversity catalogue 1.0.1 (paths on the command
         line, checked against the release checksums); work/cell_labels.json from scripts/project_world.mjs;
         scripts/inputs/known_issues.csv.
Outputs: work/map/stats.json, grid.json and cells.json, packed into data/map/ by scripts/pack_map_data.py.
Grid:    a cell counts the geospatial entries whose bounding box overlaps it; global entries and (0, 0) placeholder
         boxes are not drawn (box rules in common.py). The small-footprint layers keep boxes that cover at most 25
         cells. Each cell carries its land or water label and a biodiversity key: its continent, or its sea and
         ocean, with the counts of the biodiversity entries that name any of them (global entries counted apart).
Lists:   up to 4 local (footprint of at most 4 cells) and 3 regional core entries per cell, the most specific first;
         entries whose box is known to be wrong are not listed.
Run:     python3 scripts/build_map_data.py GEO_CSV BIO_CSV
"""
import json
import re
import sys

import numpy as np
import pandas as pd

from common import NC, NR, RES, ROOT, boxes, clean_host, flags, items, read_release, spans

OUT = ROOT / "work/map"
SMALL = 25                    # small footprint: at most 25 cells, about 10 x 10 degrees
LOCAL = 4                     # local datasets: footprint of at most 4 cells
NOT_LISTED = {"wrong_box", "wide_crossing_box"}

geo = read_release(sys.argv[1], "geo")
bio = read_release(sys.argv[2], "bio")
OUT.mkdir(parents=True, exist_ok=True)


def num(s):
    return pd.to_numeric(s, errors="coerce")


def years(df):
    y = num(df["year"])
    h = y[(y >= 2000) & (y <= 2026)].astype(int).value_counts().sort_index()
    return {"before_2000": int((y < 2000).sum()), "by_year": {int(k): int(v) for k, v in h.items()}}


def vc(df, col, n=None, multi=True):
    s = df[col].dropna()
    s = s.str.split(";").explode().str.strip() if multi else s
    v = s.value_counts()
    return {k: int(x) for k, x in (v.head(n) if n else v).items()}


# ---------------------------------------------------------------- boxes and known problems
bx = boxes(geo)
flag = flags(geo, bio, bx)
W, S, E, N = (bx[k].to_numpy() for k in ("w", "s", "e", "n"))
CROSS = bx["cross"].to_numpy()
idx = np.flatnonzero(bx["use"].to_numpy())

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
    },
    "bio": {
        "entries": len(bio), "core": int(bio_core.sum()), "global": int(bio_global.sum()),
        "tier": vc(bio, "tier", multi=False), "record_class": vc(bio, "record_class", multi=False),
        "groups": vc(bio, "groups"), "data_types": vc(bio, "data_types"), "realms": vc(bio, "realms"),
        "extent": vc(bio, "extent", multi=False), "regions": vc(bio, "regions"),
        "no_region": int(bio["regions"].isna().sum()),
        "licence": vc(bio, "licence_class", multi=False), "access": vc(bio, "access_route", multi=False),
        "repositories": vc(bio, "repository", 15, multi=False), "years": years(bio),
        "pathogens_parasites": {"n": int(has_pp.sum()), "no_term": int((has_pp & ~pp_text).sum())},
    },
    "flagged": {k: sum(1 for v in flag.values() if v[0] == k) for k in sorted({v[0] for v in flag.values()})},
}
THEMES = list(stats["geo"]["themes"].keys())
GTYPES = list(stats["geo"]["data_types"].keys())

# ---------------------------------------------------------------- grid layers
segs = []                                     # (position in idx, r0, r1, c0, c1)
for j, i in enumerate(idx):
    r0, r1, parts = spans(W[i], S[i], E[i], N[i], CROSS[i])
    segs.extend((j, r0, r1, c0, c1) for c0, c1 in parts)
segs = np.array(segs)
theme_sets = geo["themes"].map(items).to_numpy()
area = np.zeros(len(geo))
for j, rr0, rr1, cc0, cc1 in segs:
    area[idx[j]] += (rr1 - rr0 + 1) * (cc1 - cc0 + 1)
small_ent = area <= SMALL
ent = idx[segs[:, 0]]
layers = [np.ones(len(segs), bool), geo_core.to_numpy()[ent]]
layers += [np.array([t in theme_sets[i] for i in ent]) for t in THEMES]
layers += [small_ent[ent]] + [small_ent[ent] & layers[2 + k] for k in range(len(THEMES))]
D = np.zeros((len(layers), NR + 1, NC + 1), dtype=np.int64)
for k, m in enumerate(layers):                # 2-D difference arrays, summed below
    q = segs[m]
    np.add.at(D[k], (q[:, 1], q[:, 3]), 1)
    np.add.at(D[k], (q[:, 1], q[:, 4] + 1), -1)
    np.add.at(D[k], (q[:, 2] + 1, q[:, 3]), -1)
    np.add.at(D[k], (q[:, 2] + 1, q[:, 4] + 1), 1)
G = D.cumsum(axis=1).cumsum(axis=2)[:, :NR, :NC]
assert G.min() >= 0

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
    "total": G[0].ravel().tolist(), "core": G[1].ravel().tolist(),
    "theme": {t: G[2 + k].ravel().tolist() for k, t in enumerate(THEMES)},
    "small": G[2 + len(THEMES)].ravel().tolist(), "small_cells": SMALL,
    "theme_small": {t: G[3 + len(THEMES) + k].ravel().tolist() for k, t in enumerate(THEMES)},
    "n_small": int(small_ent[idx].sum()), "n_boxed": int(len(idx)),
    "labels": lab["cells"], "key": [key_index.get(k, -1) for k in cell_keys],
    "geo_global": {"n": int((geo["extent"] == "global").sum()), "themes": [int(gth.get(t, 0)) for t in THEMES]},
    "geo_region_nobox": geo_by_region_nobox,
    "bio_keys": bio_keys,
    "bio_global": bio_block(bio[bio_global]),
    "bio_no_region": int(bio["regions"].isna().sum()),
}

# ---------------------------------------------------------------- top entries per cell
cit, dl, vw = (num(geo[c]).fillna(0).to_numpy() for c in ["citations", "downloads", "views"])
yr = num(geo["year"]).fillna(0).to_numpy()
listable = ~geo["entry_id"].map(lambda x: flag.get(x, ("",))[0] in NOT_LISTED).to_numpy()


def paint(mask, k, score):
    slots = -np.ones((NR, NC, k), dtype=np.int64)
    fill = np.zeros((NR, NC), dtype=np.int64)
    order = np.argsort(-score[idx][segs[:, 0]], kind="stable")
    for q in segs[order]:
        i = idx[q[0]]
        if not mask[i]:
            continue
        sub = fill[q[1]:q[2] + 1, q[3]:q[4] + 1]
        rr, cc = np.nonzero(sub < k)
        if len(rr):
            slots[q[1] + rr, q[3] + cc, sub[rr, cc]] = i
            sub[rr, cc] += 1
    return slots


titled = geo["title"].fillna("").str.count(r"[A-Za-z]").to_numpy() >= 12
core_np = geo_core.to_numpy()
base = core_np & titled & listable
score_local = core_np * 100 + np.log1p(cit) * 3 + np.log1p(dl) + np.log1p(vw) / 2 + (yr - 2000) / 100
local = paint(base & (area <= LOCAL), 4, score_local)
score_regional = core_np * 100 - np.log(np.maximum(area, 1)) * 10 + np.log1p(cit) + np.log1p(dl) / 2   # most specific first
regional = paint(base & (area > LOCAL), 3, score_regional)
chosen = np.unique(np.concatenate([local[local >= 0], regional[regional >= 0]]))
pos = {int(i): k for k, i in enumerate(chosen)}
TI = {t: k for k, t in enumerate(THEMES)}
YI = {t: k for k, t in enumerate(GTYPES)}


def short(t, m=120):
    t = re.sub(r"\s+", " ", str(t)).strip()
    return t if len(t) <= m else t[:m - 1].rstrip() + "…"


def rec_geo(i):
    r = geo.iloc[i]
    ps, pe = r["period_start"], r["period_end"]
    return [r["entry_id"], short(r["title"]), clean_host(r["host"]),
            "" if pd.isna(r["year"]) else r["year"] + (" (implausible year)" if r["year_flag"] == "implausible year" else ""),
            [TI[t] for t in items(r["themes"]) if t in TI], [YI[t] for t in items(r["data_types"]) if t in YI],
            r["resolution_class"], "" if pd.isna(ps) else f"{ps}–{pe}", r["licence_class"], r["access_route"],
            r["link"], [round(float(x), 2) for x in (W[i], S[i], E[i], N[i])], r["record_class"],
            int(r["core"] == "True")]


cells = {
    "fields": ["id", "title", "host", "year", "themes", "types", "resolution", "period", "licence",
               "access", "link", "bbox", "class", "core"],
    "geo_types": GTYPES,
    "records": [rec_geo(int(i)) for i in chosen],
    "local": [[pos[int(x)] for x in v if x >= 0] for v in local.reshape(-1, 4)],
    "regional": [[pos[int(x)] for x in v if x >= 0] for v in regional.reshape(-1, 3)],
}

for name, obj in [("stats", stats), ("grid", grid), ("cells", cells)]:
    with open(OUT / f"{name}.json", "w") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"), default=str)
print("geo boxes drawn", len(idx), "placeholder boxes", int(bx["placeholder"].sum()), "segments", len(segs),
      "max cell", int(G[0].max()), "cells>0", int((G[0] > 0).sum()), "biodiversity keys", len(keys),
      "records in cells.json", len(chosen), "flagged", stats["flagged"])
