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
MD5 = {"geo": "8bdd1b992f39adeaaa139234c108cbd9", "bio": "2dadcc6b1167705ef007a23626f89faa"}
from config import (ANTIMERIDIAN_EDGE, ANTIMERIDIAN_GAP, MAP_CELL as RES, NEAR_FULL_WIDTH,  # noqa: E402
                    WIDE_CROSSING)
NR, NC = 180 // RES, 360 // RES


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


def gap_at_antimeridian(w, e):
    """For boxes that do not cross the antimeridian (w <= e): True where the box spans NEAR_FULL_WIDTH degrees or more,
    has its west edge at or west of -ANTIMERIDIAN_EDGE and its east edge at or east of ANTIMERIDIAN_EDGE, and leaves
    out a gap of ANTIMERIDIAN_GAP degrees or more at the antimeridian. Works on numbers and on numpy arrays."""
    width = e - w
    return (width >= NEAR_FULL_WIDTH) & (w <= -ANTIMERIDIAN_EDGE) & (e >= ANTIMERIDIAN_EDGE) & \
        (360 - width >= ANTIMERIDIAN_GAP)


def boxes(geo):
    """Bounding boxes in the convention of the map.

    Longitudes above 180 are moved to -180..180. A box whose edges lie 360 degrees or more apart (edges written in
    both conventions, or west 180 and east -180) covers all longitudes. A west edge east of the east edge marks a box
    that crosses the antimeridian. Boxes of zero size at (0, 0) are placeholders and are not used, as the releases do
    for placeholder points; so are points at a corner of the map (longitude 180 or -180 with latitude 90 or -90) and
    boxes of zero width on the antimeridian, whose longitudes are unknown. Global entries are not drawn either.
    A box that crosses the antimeridian over WIDE_CROSSING degrees or more (wide_crossing), or that does not cross it
    but spans NEAR_FULL_WIDTH degrees or more with both edges beyond ANTIMERIDIAN_EDGE and a gap of ANTIMERIDIAN_GAP
    degrees or more at the antimeridian (antimeridian_gap), may have its edges the wrong way round (config.py).
    Returns a DataFrame with w, s, e, n, cross, placeholder, corner_point, antimeridian_line, wide_crossing,
    antimeridian_gap and use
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
    gap = has & ~cross & gap_at_antimeridian(w, e)
    out = pd.DataFrame({"w": w, "s": s, "e": e, "n": n, "cross": cross, "placeholder": placeholder,
                        "corner_point": corner, "antimeridian_line": line,
                        "wide_crossing": cross & (width >= WIDE_CROSSING), "antimeridian_gap": gap}, index=geo.index)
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


NOT_DRAWN = {"wrong_box", "wide_crossing_box", "antimeridian_gap_box"}   # kinds of flags() whose boxes are left off the map
BOX_FLAGS = NOT_DRAWN | {"placeholder_box", "corner_point", "antimeridian_line"}   # boxes left out by known problems
REGIONS_FROM_BOX = "The regions of the entry were derived from this box, so they are not used either."


def wrong_parts():
    """Single parts (points or boxes) of entries with several that are known to be wrong:
    {entry_id: [((w, s, e, n), note)]} from scripts/inputs/wrong_parts.csv; the other parts are drawn."""
    out = {}
    with open(ROOT / "scripts/inputs/wrong_parts.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            box = tuple(round(float(r[k]), 5) for k in ("west", "south", "east", "north"))
            out.setdefault(r["entry_id"], []).append((box, r["note"]))
    return out


def wrong_points():
    """Points that a host gives to entries but that are not the place of their data (defaults of a portal, or a place
    geocoded from the wrong name): [(host, lon, lat, entries excepted, note)] from scripts/inputs/wrong_points.csv; the
    excepted entries are those whose data do lie at the point."""
    with open(ROOT / "scripts/inputs/wrong_points.csv", newline="", encoding="utf-8") as f:
        return [(r["host"], float(r["lon"]), float(r["lat"]), set(filter(None, r["except"].split(";"))), r["note"])
                for r in csv.DictReader(f)]


def flags(geo, bio, bx):
    """Entries with a known problem: scripts/inputs/known_issues.csv (one row per problem), the single wrong parts of
    scripts/inputs/wrong_parts.csv, the catalogue's known_issue column (also shown for the geospatial entries that
    share a DOI with the flagged entry) and the box rules above. Returns {entry_id: (kinds, note)}, kinds a frozenset
    and note the text shown with the entry; kind out_of_scope changes how the site ranks an entry, and the kinds in
    NOT_DRAWN leave its box off the map. A geospatial entry whose box is left out (BOX_FLAGS) and whose regions the
    release derived from the box (region_basis coordinates) gets the sentence REGIONS_FROM_BOX.
    geo needs entry_id, extent, region_basis, host, doi and member_dois; bio needs entry_id, known_issue, doi and
    member_dois."""
    out = {}

    def add(eid, kind, note):
        kinds, notes = out.setdefault(eid, ([], []))
        if kind not in kinds:
            kinds.append(kind)
            if note not in notes:
                notes.append(note)
    with open(ROOT / "scripts/inputs/known_issues.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            add(r["entry_id"], r["kind"], r["note"])
    for eid, parts in wrong_parts().items():
        add(eid, "wrong_part", " ".join(n for _, n in parts))
    nonglobal = (geo["extent"] != "global").to_numpy()
    for eid in geo.loc[bx["placeholder"].to_numpy(), "entry_id"]:
        add(eid, "placeholder_box", "The source record gives the box (0, 0, 0, 0), a placeholder, so the entry is not "
                                    "placed on the map.")
    for eid in geo.loc[bx["corner_point"].to_numpy() & nonglobal, "entry_id"]:
        add(eid, "corner_point", "The source record gives a single point at a corner of the map (longitude 180 or "
                                 "-180, latitude 90 or -90), a placeholder, so the entry is not placed on the map.")
    for eid in geo.loc[bx["antimeridian_line"].to_numpy() & nonglobal, "entry_id"]:
        add(eid, "antimeridian_line", "The box in the source record has no width and lies on the antimeridian, so its "
                                      "longitudes are unknown and the entry is not placed on the map.")
    for eid in geo.loc[bx["wide_crossing"].to_numpy() & nonglobal, "entry_id"]:
        add(eid, "wide_crossing_box", f"The box crosses the antimeridian and spans at least {WIDE_CROSSING}° of "
                                      "longitude; its east and west edges may be the wrong way round in the source "
                                      "record, so the entry is not drawn on the map.")
    for eid in geo.loc[bx["antimeridian_gap"].to_numpy() & nonglobal, "entry_id"]:
        add(eid, "antimeridian_gap_box", f"The box spans at least {NEAR_FULL_WIDTH}° of longitude but leaves out a band "
                                         f"of at least {ANTIMERIDIAN_GAP}° at the antimeridian; its east and west "
                                         "edges may be the wrong way round in the source record, so the entry is not "
                                         "drawn on the map.")
    # points of wrong_points.csv, and boxes with such a point on an edge (boxes of series, built from the points of
    # their items: one wrongly placed item sets an edge)
    W, S, E, N = (bx[k].to_numpy() for k in ("w", "s", "e", "n"))
    has, point = bx["has_box"].to_numpy(), (W == E) & (S == N)
    for host, lon, lat, excepted, note in wrong_points():
        ours = has & (geo["host"] == host).to_numpy()
        on_edge = ((np.abs(W - lon) < 1e-6) | (np.abs(E - lon) < 1e-6)) & (S - 1e-6 <= lat) & (lat <= N + 1e-6) | \
            ((np.abs(S - lat) < 1e-6) | (np.abs(N - lat) < 1e-6)) & (W - 1e-6 <= lon) & (lon <= E + 1e-6)
        for eid in geo.loc[ours & point & on_edge, "entry_id"]:
            if eid not in excepted:
                add(eid, "wrong_box", note)
        where = note.split(" gives the point ")[1].split(" to ")[0].replace(" (", ", ").rstrip(")")
        for eid in geo.loc[ours & ~point & on_edge, "entry_id"]:
            add(eid, "wrong_box", f"The box of this entry has an edge at the point {where}, which {host} gives to "
                                  "records whose data lie elsewhere; it was built from the positions of such records, "
                                  "so the entry is not drawn on the map.")
    from_box = set(geo.loc[(geo["region_basis"] == "coordinates").to_numpy(), "entry_id"])
    for eid, (kinds, notes) in out.items():
        if eid in from_box and BOX_FLAGS & set(kinds):
            notes.append(REGIONS_FROM_BOX)
    noted = bio.loc[bio["known_issue"].notna(), ["entry_id", "known_issue"]]
    for eid, note in noted.itertuples(index=False):
        add(eid, "catalogue_known_issue", note)
    notes = dict(noted.itertuples(index=False))
    pairs = shared_pairs(geo, bio)
    for b, g in pairs:
        if b in notes:
            add(g, "catalogue_known_issue", f"{notes[b]} (noted for {b}, which shares the DOI of this entry)")
    # a biodiversity entry with the DOI of a geospatial entry whose box is known to be wrong: the DataCite record of the
    # DOI gives the same coordinates, so they are not drawn for it either (its own regions come from its own record)
    for b, g in pairs:
        gk, gn = out.get(g, ([], []))
        for kind in NOT_DRAWN.intersection(gk):
            if kind not in out.get(b, ([], []))[0]:
                note = " ".join(n for n in gn if n != REGIONS_FROM_BOX)
                add(b, kind, f"{note} (noted for {g}, which shares the DOI of this entry)")
    return {eid: (frozenset(kinds), " ".join(notes)) for eid, (kinds, notes) in out.items()}
