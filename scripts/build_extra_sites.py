"""Field sites of catalogue entries whose own data give coordinates that their metadata lack.

At present one entry: CropPol (BDC-372521; Allen-Perkins et al. 2022, Ecology 103: e3614), whose field-level table
gives the coordinates of its fields. Fields are grouped by cell (config.SITE_CELL, 0.5 degree) and each group becomes
the box around its fields, so the site shows where the data are without copying the table. Of the 3,448 fields, 372
give no coordinates; the fields in WRONG_SITES lie at sea, far from the place their study names, and are left out.
Input:   the CropPol field-level CSV, Final_Data/CropPol_field_level_data.csv of github.com/ibartomeus/OBservData at
         commit 99c69dbab4fa7cbdb630ff3e9bd9989b3de9548b (MIT licence; CROPPOL_URL, its SHA-256 is checked).
Output:  scripts/inputs/extra_sites.csv (entry_id, west, south, east, north, fields, source).
Run:     python3 scripts/build_extra_sites.py CROPPOL_FIELD_LEVEL_CSV
"""
import hashlib
import sys

import numpy as np
import pandas as pd

from common import ROOT

from config import SITE_CELL as CELL

CROPPOL_URL = ("https://raw.githubusercontent.com/ibartomeus/OBservData/99c69dbab4fa7cbdb630ff3e9bd9989b3de9548b/"
               "Final_Data/CropPol_field_level_data.csv")
CROPPOL_SHA256 = "ecfa84d1f6a52f24f13b7096347a59f231e8cc77eef8692b0a0183ceca86f879"
# (study, site) of fields whose coordinates are wrong: the Iloilo sites of Horgan's 2015 studies (Philippines) are
# given at 10.8947 N, 121.7428 E, in the sea about 25 km west of Panay, while Iloilo lies on the island's south-east coast
WRONG_SITES = {(f"Finbarr_G_Horgan_{crop}_Philippines_2015", site)
               for crop in ("Abelmoschus_esculentus", "Cucumis_sativus", "Lagenaria_siceraria", "Luffa_acutangula", "Momordica_charantia")
               for site in ("Iloilo_dry", "Iloilo_wet")}


def main(path):
    h = hashlib.sha256(open(path, "rb").read()).hexdigest()
    if h != CROPPOL_SHA256:
        sys.exit(f"{path}: checksum {h} differs from the CropPol file used for the site")
    d = pd.read_csv(path, usecols=["study_id", "site_id", "latitude", "longitude"], low_memory=False)
    wrong = [(s, t) in WRONG_SITES for s, t in zip(d.study_id, d.site_id.astype(str))]
    print("fields", len(d), "without coordinates", int(d.latitude.isna().sum()), "left out as wrong", sum(wrong))
    d = d[~np.array(wrong) & d.latitude.between(-90, 90) & d.longitude.between(-180, 180)]
    d = d.assign(cx=np.floor(d.longitude / CELL), cy=np.floor(d.latitude / CELL))
    g = d.groupby(["cx", "cy"]).agg(west=("longitude", "min"), south=("latitude", "min"), east=("longitude", "max"),
                                    north=("latitude", "max"), fields=("latitude", "size")).reset_index()
    out = g[["west", "south", "east", "north", "fields"]].round(5)
    out.insert(0, "entry_id", "BDC-372521")
    out["source"] = "CropPol field-level data, github.com/ibartomeus/OBservData (MIT licence)"
    out.to_csv(ROOT / "scripts/inputs/extra_sites.csv", index=False)
    print("cells", len(out), "fields", int(out.fields.sum()))


if __name__ == "__main__":
    main(sys.argv[1])
