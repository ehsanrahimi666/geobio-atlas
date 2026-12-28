"""Footprints for the zoomable map, and the pairs of entries that the two catalogues share.

Inputs:  the geospatial and biodiversity catalogue releases (checked against their MD5 checksums),
         scripts/inputs/known_issues.csv and wrong_parts.csv (read through common.flags), and
         scripts/inputs/datacite_geo.jsonl.gz (the DataCite
         geoLocations of the biodiversity DOIs, from scripts/harvest_datacite_geo.py).
Outputs: data/map/fp.bin.gz     20 bytes per footprint, little-endian: west, south, east and north as int32 in units
                                of 1e-5 degree, then the entry index as uint32 (the GDC number, or 300000 plus the BDC
                                number). A box whose west edge lies east of its east edge crosses the antimeridian.
                                Sorted by entry index; an entry with several places has several consecutive rows.
         data/map/twins.bin.gz  8 bytes per pair, little-endian uint32: a biodiversity entry (300000 + BDC number) and
                                a geospatial entry with the same DOI. Sorted.
         data/map/fp_meta.json  counts quoted on the site, and the rules of config.py that the website applies to the
                                live DataCite records and to the squares (key screen).
Rules:   a footprint is the bounding box of a geospatial entry as common.boxes reads it (placeholder boxes at 0, 0,
         points at the corners of the map, boxes of zero width on the antimeridian and global entries are left out).
         Entries whose box is known to be wrong (kind wrong_box), that cross the antimeridian over WIDE_CROSSING degrees
         or more (kind wide_crossing_box) or that span NEAR_FULL_WIDTH degrees or more with both edges near the
         antimeridian and a gap at it (kind antimeridian_gap_box, see common.boxes) are left out as well, so that no
         dataset is drawn far from its site. A box of zero
         width and height is a point.
         A biodiversity entry gets footprints from the points and boxes of its DataCite record, unless a geospatial
         entry with the same DOI is drawn (then that entry stands for it). Points at (0, 0) or at a corner of the map,
         values outside the globe, boxes that cover the whole globe and boxes whose west and east edges may be the wrong
         way round (the two antimeridian rules of the geospatial boxes) are not used, nor are
         the entries with a wrong box of their own or of their geospatial twin, and the single wrong parts listed in
         scripts/inputs/wrong_parts.csv. An entry with more than
         MAX_PARTS places is reduced to the boxes of its points per 1-degree cell, and if still too many, to one box.
         Entries in scripts/inputs/extra_sites.csv (written by build_extra_sites.py from the entry's own data) get the
         boxes listed there, whatever their extent.
Run:     python3 scripts/build_footprints.py GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ DATACITE_GEO_JSONL
"""
import gzip
import json
import sys

import numpy as np
import pandas as pd

from common import NOT_DRAWN, ROOT, boxes, flags, gap_at_antimeridian, read_release, shared_pairs, wrong_parts

BIO_OFF = 300_000
OUT = ROOT / "data/map"
from config import (ANTIMERIDIAN_EDGE, ANTIMERIDIAN_GAP, FULL_WIDTH_LON, GLOBAL_BOX_LAT, MAX_PARTS, MERGE_CELL,
                    NEAR_FULL_WIDTH, PLACEHOLDER_VALUES, SIZE_STEPS, SQUARE_CAP, WIDE_CROSSING)


def entry_index(eid):
    return int(eid[3:]) if eid.startswith("GDC") else BIO_OFF + int(eid[4:])


def num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if np.isfinite(x) else None


def datacite_parts(locs):
    """Points and boxes of one DataCite record as [w, s, e, n] in the map convention (values rounded to 1e-5 degree),
    and the counts of the values left out: {global_boxes, values_off_the_globe, placeholders, wide_crossing_boxes,
    antimeridian_gap_boxes}, by the rules of common.boxes and config.py."""
    parts, cnt = [], {"global_boxes": 0, "values_off_the_globe": 0, "placeholders": 0, "wide_crossing_boxes": 0,
                      "antimeridian_gap_boxes": 0}
    for gl in locs:
        pt, bx = gl.get("geolocationPoint"), gl.get("geolocationBox")
        if pt:
            lat, lon = num(pt.get("pointLatitude")), num(pt.get("pointLongitude"))
            if lat is None or lon is None:
                continue
            if lon > 180 and lon <= 360:
                lon -= 360
            lat, lon = round(lat, 5), round(lon, 5)
            if abs(lat) > 90 or abs(lon) > 180 or (abs(lon) == 180 and abs(lat) == 90):
                cnt["values_off_the_globe"] += 1
                continue
            if lat in PLACEHOLDER_VALUES and lon in PLACEHOLDER_VALUES:
                cnt["placeholders"] += 1
                continue
            parts.append([lon, lat, lon, lat])
        if bx:
            w, e = num(bx.get("westBoundLongitude")), num(bx.get("eastBoundLongitude"))
            s_, n_ = num(bx.get("southBoundLatitude")), num(bx.get("northBoundLatitude"))
            if None in (w, e, s_, n_):
                continue
            if abs(e - w) >= 360 or (w <= -FULL_WIDTH_LON and e >= FULL_WIDTH_LON):
                if min(s_, n_) <= -GLOBAL_BOX_LAT and max(s_, n_) >= GLOBAL_BOX_LAT:
                    cnt["global_boxes"] += 1
                    continue
                w, e = -180.0, 180.0
            w, e = (w - 360 if w > 180 else w), (e - 360 if e > 180 else e)
            w, s_, e, n_ = round(w, 5), round(min(s_, n_), 5), round(e, 5), round(max(s_, n_), 5)
            if abs(s_) > 90 or abs(n_) > 90 or abs(w) > 180 or abs(e) > 180 or (w == e and abs(w) == 180 and n_ > s_):
                cnt["values_off_the_globe"] += 1
                continue
            if {w, s_, e, n_} <= PLACEHOLDER_VALUES:
                cnt["placeholders"] += 1
                continue
            if w > e and e + 360 - w >= WIDE_CROSSING:
                cnt["wide_crossing_boxes"] += 1
                continue
            if w <= e and gap_at_antimeridian(w, e):
                cnt["antimeridian_gap_boxes"] += 1
                continue
            parts.append([w, s_, e, n_])
    uniq = sorted({tuple(round(v, 5) for v in p) for p in parts})
    if len(uniq) > MAX_PARTS:
        cells = {}
        for w, s_, e, n_ in uniq:
            if w <= e and e - w <= MERGE_CELL and n_ - s_ <= MERGE_CELL:
                k = (int(np.floor((w + e) / 2 / MERGE_CELL)), int(np.floor((s_ + n_) / 2 / MERGE_CELL)))
                c = cells.setdefault(k, [w, s_, e, n_])
                c[0], c[1], c[2], c[3] = min(c[0], w), min(c[1], s_), max(c[2], e), max(c[3], n_)
            else:
                cells[(w, s_, e, n_)] = [w, s_, e, n_]
        uniq = sorted(tuple(c) for c in cells.values())
        if len(uniq) > MAX_PARTS:
            ws = [p[0] for p in uniq if p[0] <= p[2]] or [-180]
            es = [p[2] for p in uniq if p[0] <= p[2]] or [180]
            uniq = [(min(ws), min(p[1] for p in uniq), max(es), max(p[3] for p in uniq))]
    return [list(p) for p in uniq], cnt


def main(geo_csv, bio_csv, dc_jsonl):
    geo = read_release(geo_csv, "geo", ["entry_id", "doi", "member_dois", "extent", "region_basis", "host", "west",
                                        "south", "east", "north"])
    bio = read_release(bio_csv, "bio", ["entry_id", "doi", "member_dois", "known_issue", "extent"])
    assert max(int(e[3:]) for e in geo["entry_id"]) < BIO_OFF, "geospatial entry numbers reach the biodiversity offset"
    bx = boxes(geo)
    flagged = flags(geo, bio, bx)
    kinds = geo["entry_id"].map(lambda e: flagged.get(e, (frozenset(),))[0])
    wrong = kinds.map(lambda k: bool(k & NOT_DRAWN)).to_numpy()
    bad_parts = {e: {p for p, _ in ps} for e, ps in wrong_parts().items()}
    keep = bx["use"].to_numpy() & ~wrong
    b = bx[keep]
    ids = np.array([entry_index(e) for e in geo.loc[keep, "entry_id"]], dtype=np.uint32)
    q = np.round(b[["w", "s", "e", "n"]].to_numpy() * 1e5).astype("<i4")

    # Biodiversity entries placed by their own DataCite record (unless a drawn geospatial twin stands for them)
    pairs = [(entry_index(bb), entry_index(gg)) for bb, gg in shared_pairs(geo, bio)]
    drawn_geo = set(ids.tolist())
    has_drawn_twin = {a for a, g in pairs if g in drawn_geo}
    by_doi = {}
    for eid, d in zip(bio["entry_id"], bio["doi"]):
        if isinstance(d, str):
            by_doi.setdefault(d.strip().lower(), []).append(eid)
    bio_flag = dict(zip(bio["entry_id"], bio["known_issue"].notna()))
    bio_global = set(bio.loc[bio["extent"] == "global", "entry_id"])
    bq, bi, bstat = [], [], {"records_with_points_or_boxes": 0, "entries_placed": 0, "parts": 0, "points": 0,
                             "global_boxes": 0, "values_off_the_globe": 0, "placeholders": 0, "wide_crossing_boxes": 0,
                             "antimeridian_gap_boxes": 0,
                             "with_drawn_twin": 0, "global_extent": 0, "known_issue": 0, "wrong_coordinates": 0,
                             "wrong_parts": 0}
    with (gzip.open(dc_jsonl, "rt") if str(dc_jsonl).endswith(".gz") else open(dc_jsonl)) as f:
        for line in f:
            r = json.loads(line)
            parts, cnt = datacite_parts(r.get("geolocations") or [])
            for k, v in cnt.items():
                bstat[k] += v
            if not parts:
                continue
            bstat["records_with_points_or_boxes"] += 1
            for eid in by_doi.get(r["doi"].lower(), []):
                i = entry_index(eid)
                if i in has_drawn_twin:
                    bstat["with_drawn_twin"] += 1
                    continue
                if eid in bio_global:
                    bstat["global_extent"] += 1
                    continue
                if bio_flag.get(eid):
                    bstat["known_issue"] += 1
                    continue
                if flagged.get(eid, (frozenset(),))[0] & NOT_DRAWN:   # wrong coordinates, its own or its twin's
                    bstat["wrong_coordinates"] += 1
                    continue
                own = [p for p in parts if tuple(p) not in bad_parts.get(eid, ())]
                bstat["wrong_parts"] += len(parts) - len(own)
                if not own:
                    continue
                bstat["entries_placed"] += 1
                for p in own:
                    bq.append([round(v * 1e5) for v in p])
                    bi.append(i)
                    bstat["parts"] += 1
                    bstat["points"] += int(p[0] == p[2] and p[1] == p[3])
    extra = pd.read_csv(ROOT / "scripts/inputs/extra_sites.csv")
    for eid, rows in extra.groupby("entry_id"):
        i = entry_index(eid)
        bstat["extra_sites_entries"] = bstat.get("extra_sites_entries", 0) + 1
        bstat["extra_sites_parts"] = bstat.get("extra_sites_parts", 0) + len(rows)
        for w, s_, e, n_ in rows[["west", "south", "east", "north"]].to_numpy():
            bq.append([round(v * 1e5) for v in (w, s_, e, n_)])
            bi.append(i)
    if bq:
        q = np.vstack([q, np.array(bq, dtype="<i4")])
        ids = np.concatenate([ids, np.array(bi, dtype=np.uint32)])
    order = np.argsort(ids, kind="stable")
    q, ids = q[order], ids[order]
    rows = np.empty(len(ids), dtype=[("c", "<i4", 4), ("i", "<u4")])
    rows["c"], rows["i"] = q, ids
    (OUT / "fp.bin.gz").write_bytes(gzip.compress(rows.tobytes(), 9, mtime=0))

    # Entries listed in both catalogues share a DOI (common.shared_pairs)
    tw = np.array(pairs, dtype="<u4").reshape(-1, 2)
    (OUT / "twins.bin.gz").write_bytes(gzip.compress(tw.tobytes(), 9, mtime=0))

    glob, has = (geo["extent"] == "global").to_numpy(), bx["has_box"].to_numpy()
    width = np.where(b["cross"], b["e"] + 360 - b["w"], b["e"] - b["w"]).astype(float)
    side = np.maximum(width, (b["n"] - b["s"]).to_numpy())
    geo_ids = ids[ids < BIO_OFF]
    drawn = set(geo_ids.tolist())
    meta = {
        "footprints": int(len(set(ids.tolist()))),
        "geo_footprints": int(len(drawn)),
        "bio_footprints": int(bstat["entries_placed"]) + int(bstat.get("extra_sites_entries", 0)),
        "footprint_parts": int(len(ids)),
        "points": int(((q[:, 0] == q[:, 2]) & (q[:, 1] == q[:, 3])).sum()),
        "crossing_antimeridian": int((q[:, 0] > q[:, 2]).sum()),
        "bio_datacite": bstat,
        "extra_sites": {eid: str(rows["source"].iloc[0]) for eid, rows in extra.groupby("entry_id")},
        "largest_side_at_most": {str(t): int((side <= t).sum()) for t in SIZE_STEPS},
        # entries not drawn, in classes that do not overlap (global first, then the reasons of the others)
        "left_out": {k: int(v.sum()) for k, v in {
            "global_entries": glob,
            "no_box": ~glob & ~has,
            "placeholder_boxes": ~glob & bx["placeholder"].to_numpy(),
            "corner_points": ~glob & bx["corner_point"].to_numpy(),
            "antimeridian_lines": ~glob & bx["antimeridian_line"].to_numpy(),
            "wrong_box": bx["use"].to_numpy() & kinds.map(lambda k: "wrong_box" in k).to_numpy(),
            "wide_crossing_box": bx["use"].to_numpy() & kinds.map(lambda k: "wide_crossing_box" in k
                                                                   and "wrong_box" not in k).to_numpy(),
            "antimeridian_gap_box": bx["use"].to_numpy() & kinds.map(lambda k: "antimeridian_gap_box" in k
                                                                      and "wrong_box" not in k).to_numpy(),
            "total": ~keep,
        }.items()},
        "twin_pairs": int(len(tw)),
        "bio_with_twin": int(len(set(tw[:, 0].tolist()))) if len(tw) else 0,
        "bio_with_drawn_twin": int(len({int(a) for a, g in tw if int(g) in drawn})),
        "geo_with_twin": int(len(set(tw[:, 1].tolist()))) if len(tw) else 0,
        "units": "1e-5 degree",
        "screen": {"wide_crossing": WIDE_CROSSING, "placeholder_values": sorted(PLACEHOLDER_VALUES),
                   "full_width_lon": FULL_WIDTH_LON, "global_box_lat": GLOBAL_BOX_LAT, "near_full_width": NEAR_FULL_WIDTH,
                   "antimeridian_gap": ANTIMERIDIAN_GAP, "antimeridian_edge": ANTIMERIDIAN_EDGE,
                   "square_cap": list(SQUARE_CAP)},
    }
    with open(OUT / "fp_meta.json", "w") as f:
        json.dump(meta, f, separators=(",", ":"))
    lo = meta["left_out"]
    assert sum(v for k, v in lo.items() if k != "total") == lo["total"] == len(geo) - len(drawn), lo
    print("footprints", meta["footprints"], "points", meta["points"], "crossing", meta["crossing_antimeridian"],
          "left out", meta["left_out"], "twin pairs", meta["twin_pairs"], "biodiversity entries with a drawn twin",
          meta["bio_with_drawn_twin"])


if __name__ == "__main__":
    main(*sys.argv[1:4])
