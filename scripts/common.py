"""Shared rules of the GeoBio Atlas build: release checks, bounding boxes, map cells, hosts and flagged entries.

Used by build_map_data.py and build_search_index.py, so that the map and the search read every box in the same way.
"""
import csv
import hashlib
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


def read_release(path, name, usecols=None):
    """Read a catalogue release after checking its MD5 checksum; empty fields become missing values.
    usecols limits the columns read, which keeps memory low when the long text fields are not needed."""
    h = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    if h.hexdigest() != MD5[name]:
        sys.exit(f"{path}: checksum differs from the {name} release")
    return pd.read_csv(path, dtype=str, keep_default_na=False, na_values=[""], low_memory=False, usecols=usecols)


def items(s):
    return [] if pd.isna(s) else [x.strip() for x in str(s).split(";") if x.strip()]


# DataCite writes unknown values as codes such as ":unav", ":unas" or ":none" (also in brackets)
PLACEHOLDER_HOST = re.compile(r"^\(?:(unac|unal|unap|unas|unav|unkn|none|null|tba|etal)\)?$", re.I)


def clean_host(v):
    return "" if pd.isna(v) or PLACEHOLDER_HOST.match(str(v).strip()) else str(v).strip()


def boxes(geo):
    """Bounding boxes in the convention of the map.

    Longitudes above 180 are moved to -180..180. A box whose edges lie 360 degrees or more apart (edges written in
    both conventions, or west 180 and east -180) covers all longitudes. A west edge east of the east edge marks a box
    that crosses the antimeridian. Boxes of zero size at (0, 0) are placeholders and are not used, as the releases do
    for placeholder points; so are points at a corner of the map (longitude 180 or -180 with latitude 90 or -90) and
    boxes of zero width on the antimeridian, whose longitudes are unknown. Global entries are not drawn either.
    Returns a DataFrame with w, s, e, n, cross, placeholder, corner_point, antimeridian_line, wide_crossing and use
    (drawn on the map, before the known problems of flags() are applied).
    """
    b = geo[["west", "south", "east", "north"]].apply(pd.to_numeric, errors="coerce")
    has = b.notna().all(axis=1).to_numpy()
    w, e = b["west"].to_numpy().copy(), b["east"].to_numpy().copy()
    s = np.clip(b["south"].to_numpy(), -90, 90)
    n = np.clip(b["north"].to_numpy(), -90, 90)
    full = np.abs(e - w) >= 360
    w = np.where(w > 180, w - 360, w)
    e = np.where(e > 180, e - 360, e)
    w = np.where(full, -180.0, w)
    e = np.where(full, 180.0, e)
    s, n = np.minimum(s, n), np.maximum(s, n)
    placeholder = has & (w == 0) & (e == 0) & (s == 0) & (n == 0)
    corner = has & (w == e) & (s == n) & (np.abs(w) == 180) & (np.abs(s) == 90)
    line = has & ~full & (w == e) & (n > s) & (np.abs(w) == 180)
    cross = has & (w > e)
    width = np.where(cross, e + 360 - w, e - w)
    out = pd.DataFrame({"w": w, "s": s, "e": e, "n": n, "cross": cross, "placeholder": placeholder,
                        "corner_point": corner, "antimeridian_line": line,
                        "wide_crossing": cross & (width >= WIDE_CROSSING)}, index=geo.index)
    out["has_box"] = has
    out["use"] = has & ~placeholder & ~corner & ~line & (geo["extent"] != "global").to_numpy()
    return out


def doi_sets(df):
    """DOIs of each entry: its own DOI and those of the versions and copies merged into it (member_dois), lower case."""
    out = []
    for d, m in zip(df["doi"], df["member_dois"]):
        parts = [d, *(m.split(";") if isinstance(m, str) else [])]
        out.append({x.strip().lower() for x in parts if isinstance(x, str) and x.strip()})
    return out


def shared_pairs(geo, bio):
    """Pairs (biodiversity entry_id, geospatial entry_id) that share a DOI. This reproduces the
    in_biodiversity_catalogue flag of the geospatial release."""
    by_doi = {}
    for eid, ds in zip(geo["entry_id"], doi_sets(geo)):
        for d in ds:
            by_doi.setdefault(d, set()).add(eid)
    return sorted({(b, g) for b, ds in zip(bio["entry_id"], doi_sets(bio)) for d in ds if d in by_doi for g in by_doi[d]})


NOT_DRAWN = {"wrong_box", "wide_crossing_box"}     # kinds of flags() whose boxes are left off the map


def flags(geo, bio, bx):
    """Entries with a known problem: scripts/inputs/known_issues.csv, the catalogue's known_issue column (also shown for
    the geospatial entries that share a DOI with the flagged entry) and the box rules above. Returns
    {entry_id: (kind, note)}; kinds out_of_scope and those in NOT_DRAWN change how the site ranks and draws them.
    geo needs entry_id, extent, doi and member_dois; bio needs entry_id, known_issue, doi and member_dois."""
    out = {}
    with open(ROOT / "scripts/inputs/known_issues.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            out[r["entry_id"]] = (r["kind"], r["note"])
    nonglobal = (geo["extent"] != "global").to_numpy()
    for eid in geo.loc[bx["placeholder"].to_numpy(), "entry_id"]:
        out.setdefault(eid, ("placeholder_box", "The source record gives the box (0, 0, 0, 0), a placeholder, so the "
                                                "entry is not placed on the map."))
    for eid in geo.loc[bx["corner_point"].to_numpy() & nonglobal, "entry_id"]:
        out.setdefault(eid, ("corner_point", "The source record gives a single point at a corner of the map (longitude "
                                             "180 or -180, latitude 90 or -90), a placeholder, so the entry is not placed on the map."))
    for eid in geo.loc[bx["antimeridian_line"].to_numpy() & nonglobal, "entry_id"]:
        out.setdefault(eid, ("antimeridian_line", "The box in the source record has no width and lies on the antimeridian, "
                                                  "so its longitudes are unknown and the entry is not placed on the map."))
    for eid in geo.loc[bx["wide_crossing"].to_numpy() & nonglobal, "entry_id"]:
        out.setdefault(eid, ("wide_crossing_box", f"The box crosses the antimeridian and spans at least {WIDE_CROSSING}° "
                                                  "of longitude; its east and west edges may be swapped in the source "
                                                  "record, so the entry is not drawn on the map."))
    noted = bio.loc[bio["known_issue"].notna(), ["entry_id", "known_issue"]]
    for eid, note in noted.itertuples(index=False):
        out.setdefault(eid, ("catalogue_known_issue", note))
    notes = dict(noted.itertuples(index=False))
    for b, g in shared_pairs(geo, bio):
        if b in notes:
            out.setdefault(g, ("catalogue_known_issue", f"{notes[b]} (noted for {b}, which shares the DOI of this entry)"))
    return out
