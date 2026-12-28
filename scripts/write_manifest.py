"""Write data/manifest.json: the inputs of the build (release checksums, the bundled inputs and the package versions)
and the size and SHA-256 checksum of every file under data/, so that a rebuild can be compared file by file.

Run: python3 scripts/write_manifest.py GEO_CSV BIO_CSV
"""
import hashlib
import json
import platform
import sys
from pathlib import Path

import numpy as np
import pandas as pd

from common import MD5, ROOT


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


lock = json.load(open(ROOT / "scripts/package-lock.json"))["packages"]
manifest = {
    "inputs": {
        "geo_catalogue": {"release": "10.5281/zenodo.25416037", "md5": MD5["geo"], "sha256": sha256(sys.argv[1])},
        "bio_catalogue": {"release": "10.5281/zenodo.25175188", "md5": MD5["bio"], "sha256": sha256(sys.argv[2])},
        "bundled": {str(p.relative_to(ROOT)): sha256(p) for p in sorted((ROOT / "scripts/inputs").iterdir()) if p.is_file()},
    },
    "vendored": {str(p.relative_to(ROOT)): sha256(p) for p in sorted((ROOT / "assets/vendor").iterdir()) if p.is_file()},
    "software": {"python": platform.python_version(), "numpy": np.__version__, "pandas": pd.__version__,
                 **{k.split("node_modules/")[-1]: v["version"] for k, v in lock.items() if k.startswith("node_modules/")}},
    "files": [{"path": str(p.relative_to(ROOT)), "bytes": p.stat().st_size, "sha256": sha256(p)}
              for p in sorted((ROOT / "data").rglob("*")) if p.is_file() and p.name != "manifest.json"],
}
with open(ROOT / "data/manifest.json", "w") as f:
    json.dump(manifest, f, indent=1)
print("manifest", len(manifest["files"]), "files")
