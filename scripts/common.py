"""Shared rules of the GeoBio Atlas build: release checks, bounding boxes, map cells, hosts and flagged entries.

Used by build_map_data.py and build_search_index.py, so that the map and the search read every box in the same way.
"""
import csv
import hashlib
import math
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RES = 2
NR, NC = 180 // RES, 360 // RES
MD5 = {"geo": "8bdd1b992f39adeaaa139234c108cbd9", "bio": "2dadcc6b1167705ef007a23626f89faa"}
WIDE_CROSSING = 300          # degrees of longitude: a box that crosses the antimeridian and is wider may have swapped edges


def read_release(path, name):
    """Read a catalogue release after checking its MD5 checksum; empty fields become missing values."""
    h = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    if h.hexdigest() != MD5[name]:
        sys.exit(f"{path}: checksum differs from the {name} release")
    return pd.read_csv(path, dtype=str, keep_default_na=False, na_values=[""], low_memory=False)


def items(s):
    return [] if pd.isna(s) else [x.strip() for x in str(s).split(";") if x.strip()]


# DataCite writes unknown values as codes such as ":unav", ":unas" or ":none" (also in brackets)
PLACEHOLDER_HOST = re.compile(r"^\(?:(unac|unal|unap|unas|unav|unkn|none|null|tba|etal)\)?$", re.I)


def clean_host(v):
    return "" if pd.isna(v) or PLACEHOLDER_HOST.match(str(v).strip()) else str(v).strip()


def boxes(geo):
    """Bounding boxes in the convention of the map.

    Longitudes above 180 are moved to -180..180. A box whose east edge lies 360 degrees or more east of its west edge
    (edges written in both conventions) covers all longitudes. A west edge east of the east edge marks a box that
    crosses the antimeridian. Boxes of zero size at (0, 0) are placeholders and are not used, as the releases do for
    placeholder points; global entries are not drawn either.
    Returns a DataFrame with w, s, e, n, cross, placeholder, wide_crossing and use (drawn on the map).
    """
    b = geo[["west", "south", "east", "north"]].apply(pd.to_numeric, errors="coerce")
    has = b.notna().all(axis=1).to_numpy()
    w, e = b["west"].to_numpy().copy(), b["east"].to_numpy().copy()
    s = np.clip(b["south"].to_numpy(), -90, 90)
    n = np.clip(b["north"].to_numpy(), -90, 90)
    full = (e - w) >= 360
    w = np.where(w > 180, w - 360, w)
    e = np.where(e > 180, e - 360, e)
    w = np.where(full, -180.0, w)
    e = np.where(full, 180.0, e)
    s, n = np.minimum(s, n), np.maximum(s, n)
    placeholder = has & (w == 0) & (e == 0) & (s == 0) & (n == 0)
    cross = has & (w > e)
    width = np.where(cross, e + 360 - w, e - w)
    out = pd.DataFrame({"w": w, "s": s, "e": e, "n": n, "cross": cross, "placeholder": placeholder,
                        "wide_crossing": cross & (width >= WIDE_CROSSING)}, index=geo.index)
    out["has_box"] = has
    out["use"] = has & ~placeholder & (geo["extent"] != "global").to_numpy()
    return out


def col(x, east):
    """Grid column of a longitude; an east edge on a cell boundary does not reach into the next cell."""
    return int(min(NC - 1, max(0, math.floor((x + 180) / RES - (1e-9 if east else 0)))))


def spans(w, s, e, n, cross):
    """Rows r0-r1 and one or two column ranges of the cells that a box overlaps."""
    r0 = int(min(NR - 1, max(0, math.floor((90 - n) / RES))))
    r1 = max(r0, int(min(NR - 1, max(0, math.floor((90 - s) / RES - 1e-9)))))
    if not cross:
        c0 = col(w, False)
        return r0, r1, [(c0, max(c0, col(e, True)))]
    a0, a1 = col(w, False), col(e, True)
    if a1 >= a0:                                   # both parts meet: every column
        return r0, r1, [(0, NC - 1)]
    return r0, r1, [(a0, NC - 1), (0, a1)]


def flags(geo, bio, bx):
    """Entries with a known problem: scripts/inputs/known_issues.csv, the catalogue's known_issue column and the box
    rules above. Returns {entry_id: (kind, note)}; kinds out_of_scope and wrong_box change how the site lists them."""
    out = {}
    with open(ROOT / "scripts/inputs/known_issues.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            out[r["entry_id"]] = (r["kind"], r["note"])
    for eid in geo.loc[bx["placeholder"].to_numpy(), "entry_id"]:
        out.setdefault(eid, ("placeholder_box", "The source record gives the box (0, 0, 0, 0), a placeholder, so the "
                                                "entry is not placed on the map."))
    for eid in geo.loc[bx["wide_crossing"].to_numpy() & (geo["extent"] != "global").to_numpy(), "entry_id"]:
        out.setdefault(eid, ("wide_crossing_box", f"The box crosses the antimeridian and spans at least {WIDE_CROSSING}° "
                                                  "of longitude; its east and west edges may be swapped in the source record."))
    for eid, note in bio.loc[bio["known_issue"].notna(), ["entry_id", "known_issue"]].itertuples(index=False):
        out.setdefault(eid, ("catalogue_known_issue", note))
    return out
