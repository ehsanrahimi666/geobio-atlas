"""Footprints for the zoomable map, and the pairs of entries that the two catalogues share.

Inputs:  the geospatial and biodiversity catalogue releases (checked against their MD5 checksums),
         scripts/inputs/known_issues.csv (read through common.flags).
Outputs: data/map/fp.bin.gz     20 bytes per footprint, little-endian: west, south, east and north as int32 in units
                                of 1e-5 degree, then the entry index as uint32 (the GDC number). A box whose west edge
                                lies east of its east edge crosses the antimeridian. Sorted by entry index.
         data/map/twins.bin.gz  8 bytes per pair, little-endian uint32: a biodiversity entry (300000 + BDC number) and
                                a geospatial entry with the same DOI. Sorted.
         data/map/fp_meta.json  counts quoted on the site.
Rules:   a footprint is the bounding box of a geospatial entry as common.boxes reads it (placeholder boxes at 0, 0,
         points at the corners of the map, boxes of zero width on the antimeridian and global entries are left out).
         Entries whose box is known to be wrong (kind wrong_box) or that cross the antimeridian over 300 degrees or more
         (kind wide_crossing_box) are left out as well, so that no dataset is drawn far from its site. A box of zero
         width and height is a point.
Run:     python3 scripts/build_footprints.py GEO_CATALOGUE_CSV_GZ BIO_CATALOGUE_CSV_GZ
"""
import gzip
import json
import sys

import numpy as np

from common import NOT_DRAWN, ROOT, boxes, flags, read_release, shared_pairs

BIO_OFF = 300_000
OUT = ROOT / "data/map"
SIZE_STEPS = [0, 0.01, 0.1, 1, 10, 90]          # degrees: the largest side of a footprint, for the counts in fp_meta


def entry_index(eid):
    return int(eid[3:]) if eid.startswith("GDC") else BIO_OFF + int(eid[4:])


def main(geo_csv, bio_csv):
    geo = read_release(geo_csv, "geo", ["entry_id", "doi", "member_dois", "extent", "west", "south", "east", "north"])
    bio = read_release(bio_csv, "bio", ["entry_id", "doi", "member_dois", "known_issue"])
    assert max(int(e[3:]) for e in geo["entry_id"]) < BIO_OFF, "geospatial entry numbers reach the biodiversity offset"
    bx = boxes(geo)
    flagged = flags(geo, bio, bx)
    kind = geo["entry_id"].map(lambda e: flagged.get(e, ("",))[0])
    wrong = kind.isin(NOT_DRAWN).to_numpy()
    keep = bx["use"].to_numpy() & ~wrong
    b = bx[keep]
    ids = np.array([entry_index(e) for e in geo.loc[keep, "entry_id"]], dtype=np.uint32)
    q = np.round(b[["w", "s", "e", "n"]].to_numpy() * 1e5).astype("<i4")
    order = np.argsort(ids, kind="stable")
    q, ids = q[order], ids[order]
    rows = np.empty(len(ids), dtype=[("c", "<i4", 4), ("i", "<u4")])
    rows["c"], rows["i"] = q, ids
    (OUT / "fp.bin.gz").write_bytes(gzip.compress(rows.tobytes(), 9, mtime=0))

    # Entries listed in both catalogues share a DOI (common.shared_pairs)
    pairs = [(entry_index(bb), entry_index(gg)) for bb, gg in shared_pairs(geo, bio)]
    tw = np.array(pairs, dtype="<u4").reshape(-1, 2)
    (OUT / "twins.bin.gz").write_bytes(gzip.compress(tw.tobytes(), 9, mtime=0))

    glob, has = (geo["extent"] == "global").to_numpy(), bx["has_box"].to_numpy()
    width = np.where(b["cross"], b["e"] + 360 - b["w"], b["e"] - b["w"]).astype(float)
    side = np.maximum(width, (b["n"] - b["s"]).to_numpy())
    drawn = set(ids.tolist())
    meta = {
        "footprints": int(len(ids)),
        "points": int((side == 0).sum()),
        "crossing_antimeridian": int(b["cross"].sum()),
        "largest_side_at_most": {str(t): int((side <= t).sum()) for t in SIZE_STEPS},
        # entries not drawn, in classes that do not overlap (global first, then the reasons of the others)
        "left_out": {k: int(v.sum()) for k, v in {
            "global_entries": glob,
            "no_box": ~glob & ~has,
            "placeholder_boxes": ~glob & bx["placeholder"].to_numpy(),
            "corner_points": ~glob & bx["corner_point"].to_numpy(),
            "antimeridian_lines": ~glob & bx["antimeridian_line"].to_numpy(),
            "wrong_box": bx["use"].to_numpy() & (kind == "wrong_box").to_numpy(),
            "wide_crossing_box": bx["use"].to_numpy() & (kind == "wide_crossing_box").to_numpy(),
            "total": ~keep,
        }.items()},
        "twin_pairs": int(len(tw)),
        "bio_with_twin": int(len(set(tw[:, 0].tolist()))) if len(tw) else 0,
        "bio_with_drawn_twin": int(len({int(a) for a, g in tw if int(g) in drawn})),
        "geo_with_twin": int(len(set(tw[:, 1].tolist()))) if len(tw) else 0,
        "units": "1e-5 degree",
    }
    with open(OUT / "fp_meta.json", "w") as f:
        json.dump(meta, f, separators=(",", ":"))
    lo = meta["left_out"]
    assert sum(v for k, v in lo.items() if k != "total") == lo["total"] == len(geo) - len(ids), lo
    print("footprints", meta["footprints"], "points", meta["points"], "crossing", meta["crossing_antimeridian"],
          "left out", meta["left_out"], "twin pairs", meta["twin_pairs"], "biodiversity entries with a drawn twin",
          meta["bio_with_drawn_twin"])


if __name__ == "__main__":
    main(*sys.argv[1:3])
