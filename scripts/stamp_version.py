"""Stamp the build: write one version code into the URLs of the site's scripts, styles and data files.

The code is the first 10 hex digits of a SHA-256 over data/manifest.json and the site's scripts and styles (with
their stamps blanked), so it changes whenever data or code change. Browsers then load a new build as a whole and
never mix cached files of two builds. Files changed: index.html, assets/js/app.js, map.js and core.js.
Run: python3 scripts/stamp_version.py (after write_manifest.py)
"""
import hashlib
import re

from common import ROOT

FILES = ["index.html", "assets/js/app.js", "assets/js/map.js", "assets/js/core.js"]
HASHED = ["data/manifest.json", "assets/js/app.js", "assets/js/map.js", "assets/js/core.js", "assets/css/site.css",
          "assets/css/fonts.css", "index.html"]
STAMP = re.compile(r"(\?v=|VERSION = ')[0-9a-f]{10}")

h = hashlib.sha256()
for name in HASHED:
    h.update(STAMP.sub(r"\g<1>0000000000", (ROOT / name).read_text(encoding="utf-8")).encode("utf-8"))
code = h.hexdigest()[:10]
for name in FILES:
    path = ROOT / name
    text = path.read_text(encoding="utf-8")
    new = STAMP.sub(r"\g<1>" + code, text)
    if new != text:
        path.write_text(new, encoding="utf-8")
print("build", code)
