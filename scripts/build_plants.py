"""Vascular plants of each botanical area, and the botanical areas of each plant species, from the World Checklist
of Vascular Plants (WCVP version 16, Royal Botanic Gardens, Kew, CC BY 3.0; Govaerts et al. 2021, Scientific Data 8:
215, https://doi.org/10.1038/s41597-021-00997-6).

Inputs:  SRC_DIR/wcvp/wcvp_names.csv and wcvp_distribution.csv (version 16, the files inside wcvp.zip from
         https://sftp.kew.org/pub/data-repositories/WCVP/), SRC_DIR/tdwg_level3.geojson (TDWG WGSRPD level 3).
Outputs: data/plants/meta.json            version, citation, licence, families and the botanical areas with counts
         data/plants/areas/CODE.json.gz   species of one area: [name, family index, flags, IPNI id], by family and name
         data/plants/species/XX.json.gz   areas of each species whose genus starts with XX: {name: [ipni, family,
                                          [[area code, flags], ...]]}
         data/plants/tdwg3.json.gz        simplified outlines of the 369 areas (0.01-degree integer steps)
Rules:   accepted species; accepted infraspecific taxa count for their species. In an area a species is native when
         any of its taxa is native there. Flags: 1 introduced, 2 extinct in the area, 4 doubtfully present.
Run:     python3 scripts/build_plants.py SRC_DIR
"""
import gzip
import json
import sys
from collections import defaultdict

import numpy as np
import pandas as pd
from shapely import simplify
from shapely.geometry import shape

from common import ROOT

OUT = ROOT / "data/plants"
CITATION = ("Govaerts R (ed.). 2026. WCVP: World Checklist of Vascular Plants, version 16 (extracted 4 June 2026). "
            "Facilitated by the Royal Botanic Gardens, Kew. https://sftp.kew.org/pub/data-repositories/WCVP/")


def read(path, cols):
    return pd.read_csv(path, sep="|", quoting=3, dtype=str, usecols=cols, keep_default_na=False, na_values=[""])


def shard_of(name):
    """File of a species: the first two letters of its name, lower case, without a leading hybrid sign."""
    key = name.lstrip("×+ ").lower()[:2]
    assert len(key) == 2 and key.isascii() and key.isalpha(), name
    return key


def main(src):
    names = read(f"{src}/wcvp/wcvp_names.csv", ["plant_name_id", "ipni_id", "taxon_rank", "taxon_status", "family",
                                                "taxon_name", "parent_plant_name_id"])
    dist = read(f"{src}/wcvp/wcvp_distribution.csv", ["plant_name_id", "area_code_l3", "area", "introduced", "extinct",
                                                     "location_doubtful"])
    acc = names[names["taxon_status"] == "Accepted"]
    sp = acc[acc["taxon_rank"] == "Species"].set_index("plant_name_id")
    infra = acc[acc["taxon_rank"] != "Species"]
    to_species = {i: i for i in sp.index}
    for i, parent in zip(infra["plant_name_id"], infra["parent_plant_name_id"]):
        if isinstance(parent, str) and parent in sp.index:
            to_species[i] = parent
    dist = dist[dist["plant_name_id"].isin(to_species)].copy()
    dist["sp"] = dist["plant_name_id"].map(to_species)
    for c in ("introduced", "extinct", "location_doubtful"):
        dist[c] = dist[c].fillna("0").astype(int)
    g = dist.groupby(["sp", "area_code_l3"]).agg(native=("introduced", lambda v: int((v == 0).any())),
                                                 extinct=("extinct", "min"), doubtful=("location_doubtful", "min"),
                                                 area=("area", "first")).reset_index()
    g["flags"] = (1 - g["native"]) | (g["extinct"] * 2) | (g["doubtful"] * 4)
    families = sorted(sp["family"].dropna().unique())
    fam = {f: k for k, f in enumerate(families)}
    sp_name, sp_fam, sp_ipni = sp["taxon_name"].to_dict(), sp["family"].map(fam).to_dict(), sp["ipni_id"].fillna("").to_dict()

    OUT.mkdir(parents=True, exist_ok=True)
    for sub in ("areas", "species"):
        (OUT / sub).mkdir(exist_ok=True)
        for old in (OUT / sub).glob("*.json.gz"):
            old.unlink()
    areas = []
    for code, rows in g.groupby("area_code_l3"):
        recs = sorted(([sp_name[s], int(sp_fam[s]), int(f), sp_ipni[s]] for s, f in zip(rows["sp"], rows["flags"])),
                      key=lambda r: (families[r[1]], r[0]))
        (OUT / "areas" / f"{code}.json.gz").write_bytes(gzip.compress(json.dumps(
            {"code": code, "name": rows["area"].iloc[0], "families": families, "species": recs},
            ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
        nat = int((rows["flags"] & 1 == 0).sum())
        areas.append([code, rows["area"].iloc[0], nat, int(len(rows) - nat)])
    by_shard = defaultdict(dict)
    for s, rows in g.groupby("sp"):
        name = sp_name[s]
        key = shard_of(name)
        by_shard[key][name] = [sp_ipni[s], int(sp_fam[s]), [[c, int(f)] for c, f in zip(rows["area_code_l3"], rows["flags"])]]
    for key, d in by_shard.items():
        (OUT / "species" / f"{key}.json.gz").write_bytes(gzip.compress(json.dumps(
            d, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8"), 9, mtime=0))
    with open(f"{src}/tdwg_level3.geojson", encoding="utf-8") as f:
        feats = json.load(f)["features"]
    outl = {}
    for ft in feats:
        geom = simplify(shape(ft["geometry"]).buffer(0), 0.03, preserve_topology=True)
        rings = []
        for poly in getattr(geom, "geoms", [geom]):
            if poly.geom_type != "Polygon" or poly.area < 1e-3:
                continue
            pts = np.round(np.asarray(poly.exterior.coords) * 100).astype(int)
            rings.append(np.vstack([pts[:1], np.diff(pts, axis=0)]).ravel().tolist())
        outl[ft["properties"]["LEVEL3_COD"]] = rings
    (OUT / "tdwg3.json.gz").write_bytes(gzip.compress(json.dumps(outl, separators=(",", ":")).encode(), 9, mtime=0))
    meta = {"version": "16", "extracted": "2026-06-04", "citation": CITATION, "licence": "CC BY 3.0",
            "licence_url": "http://creativecommons.org/licenses/by/3.0", "species": int(len(by_shard and g["sp"].unique())),
            "families": families, "areas": sorted(areas), "shards": sorted(by_shard),
            "flags": {"introduced": 1, "extinct": 2, "doubtful": 4}}
    with open(OUT / "meta.json", "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    print("species with distributions", meta["species"], "species-area pairs", len(g), "areas", len(areas),
          "shards", len(by_shard))


if __name__ == "__main__":
    main(sys.argv[1])
