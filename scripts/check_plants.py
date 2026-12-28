"""Recount the botanical areas of a few plant species and the species of a few areas straight from the WCVP files,
for tests/test_search.mjs.

The website reads data/plants, written by scripts/build_plants.py. This script reads the two WCVP tables again with
the csv module and applies the rules stated in build_plants.py: accepted species, with the accepted infraspecific
taxa of a species counted for it; in an area a species is native when any of its taxa is native there, otherwise
introduced.
Inputs:  SRC_DIR/wcvp/wcvp_names.csv and wcvp_distribution.csv (WCVP version 16).
Output:  tests/expected_plants.json
Run:     python3 scripts/check_plants.py SRC_DIR
"""
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPECIES = ["Quercus brantii", "Nothofagus antarctica", "Welwitschia mirabilis", "Pinus sylvestris", "Apium graveolens",
           "× Anacamptorchis richardiorum"]
AREAS = ["IRN", "CLC", "GRB", "AGW", "HAW"]


def main(src):
    src = Path(src) / "wcvp"
    csv.field_size_limit(10_000_000)
    species, parent = {}, {}
    with open(src / "wcvp_names.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f, delimiter="|"):
            if r["taxon_status"] != "Accepted":
                continue
            if r["taxon_rank"] == "Species":
                species[r["plant_name_id"]] = r["taxon_name"]
            elif r["infraspecific_rank"]:
                parent[r["plant_name_id"]] = r["parent_plant_name_id"]
    native = defaultdict(set)            # (species id) -> areas where some taxon is native
    seen = defaultdict(set)              # (species id) -> all areas
    with open(src / "wcvp_distribution.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f, delimiter="|"):
            sid = r["plant_name_id"]
            sid = sid if sid in species else parent.get(sid)
            if sid not in species or not r["area_code_l3"]:
                continue
            seen[sid].add(r["area_code_l3"])
            if r["introduced"] == "0":
                native[sid].add(r["area_code_l3"])
    by_name = {v: k for k, v in species.items()}
    out = {"species": {}, "areas": {}}
    for name in SPECIES:
        sid = by_name.get(name)
        out["species"][name] = None if sid is None else sorted([a, 0 if a in native[sid] else 1] for a in seen[sid])
    for code in AREAS:
        n_nat = sum(1 for s in seen if code in seen[s] and code in native[s])
        n_int = sum(1 for s in seen if code in seen[s] and code not in native[s])
        out["areas"][code] = [n_nat, n_int]
    out["species_with_areas"] = len(seen)
    (ROOT / "tests/expected_plants.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out)[:600])


if __name__ == "__main__":
    main(sys.argv[1])
