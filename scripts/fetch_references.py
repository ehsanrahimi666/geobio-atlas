"""Fetch the references cited by the methods paragraphs of the site's analysis tools from the DOI registry.

References are given by DOI (DOIS) or found by a bibliographic search of Crossref (SEARCH: the query, the first
author's family name and the year, which the record found must match). Each reference is the APA text that doi.org
returns for its DOI (content negotiation with Crossref or DataCite),
with HTML entities decoded, runs of white space joined, the archive name "Portico." that some Crossref records
add removed, and the empty editor field "In (Editor)," that the APA style gives some DataCite records removed.
Run by hand when the list changes; the result is kept in scripts/inputs/references.json and copied to
data/references.json by run_all.sh.
Run:     python3 scripts/fetch_references.py
"""
import html
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

DOIS = {
    "warren2008": "10.1111/j.1558-5646.2008.00482.x",
    "broennimann2011": "10.1111/j.1466-8238.2011.00698.x",
    "schoener1968": "10.2307/1935534",
    "dicola2017": "10.1111/ecog.02671",
    "tuck2014": "10.1002/ece3.1273",
    "poggio2021": "10.5194/soil-7-217-2021",
    "ornl_subset": "10.3334/ORNLDAAC/1379",
    "mod13q1": "10.5067/MODIS/MOD13Q1.061",
    "mod11a2": "10.5067/MODIS/MOD11A2.061",
    "mcd15a2h": "10.5067/MODIS/MCD15A2H.061",
    "mod17a2hgf": "10.5067/MODIS/MOD17A2HGF.061",
    "mod16a2gf": "10.5067/MODIS/MOD16A2GF.061",
    "gedi02a": "10.5067/GEDI/GEDI02_A.003",
    "landsat_c2l2": "10.5066/P9OGBGM6",
    "dismo": "10.32614/CRAN.package.dismo",
}
SEARCH = {
    "torres2012": ("GMES Sentinel-1 mission", "Torres", 2012),
    "tucker1979": ("Red and photographic infrared linear combinations for monitoring vegetation", "Tucker", 1979),
    "huete2002": ("Overview of the radiometric and biophysical performance of the MODIS vegetation indices", "Huete", 2002),
    "huete1988": ("A soil-adjusted vegetation index (SAVI)", "Huete", 1988),
    "gitelson1994": ("Spectral reflectance changes associated with autumn senescence of Aesculus hippocastanum and Acer platanoides leaves", "Gitelson", 1994),
    "mcfeeters1996": ("The use of the Normalized Difference Water Index (NDWI) in the delineation of open water features", "McFEETERS", 1996),
    "gao1996": ("NDWI a normalized difference water index for remote sensing of vegetation liquid water from space", "Gao", 1996),
    "garcia1991": ("Mapping burns and natural reforestation using thematic Mapper data", "García", 1991),
    "zha2003": ("Use of normalized difference built-up index in automatically mapping urban areas from TM imagery", "Zha", 2003),
    "drusch2012": ("Sentinel-2: ESA's Optical High-Resolution Mission for GMES Operational Services", "Drusch", 2012),
    "wilson2002": ("Detection of forest harvest type using multiple dates of Landsat TM imagery", "Wilson", 2002),
    "gelaro2017": ("The Modern-Era Retrospective Analysis for Research and Applications, Version 2 (MERRA-2)", "Gelaro", 2017),
}
OUT = Path(__file__).resolve().parent / "inputs/references.json"


def search(query, family, year):
    """DOI of the Crossref record that best matches the query and has the given first author and year."""
    url = "https://api.crossref.org/works?" + urllib.parse.urlencode({"query.bibliographic": query, "rows": 20})
    req = urllib.request.Request(url, headers={"User-Agent": "geobio-atlas-build/1.0"})
    for attempt in range(6):                       # Crossref answers 429 when it is busy
        try:
            items = json.loads(urllib.request.urlopen(req, timeout=60).read())["message"]["items"]
            break
        except OSError:
            time.sleep(10 * (attempt + 1))
    else:
        raise SystemExit(f"Crossref did not answer for: {query}")
    fold = lambda t: re.sub(r"[^a-z]", "", t.lower().replace("í", "i").replace("é", "e"))
    for it in items:
        first = (it.get("author") or [{}])[0].get("family", "")
        y = (it.get("issued", {}).get("date-parts") or [[None]])[0][0]
        if fold(first).startswith(fold(family)[:4]) and y == year:
            return it["DOI"], (it.get("title") or [""])[0]
    raise SystemExit(f"no Crossref record by {family} ({year}) for: {query}")


def apa(doi):
    req = urllib.request.Request(f"https://doi.org/{doi}", headers={"Accept": "text/x-bibliography; style=apa",
                                                                     "User-Agent": "geobio-atlas-build/1.0"})
    for attempt in range(4):
        try:
            text = urllib.request.urlopen(req, timeout=60).read().decode("utf-8").strip()
            if text:
                break
        except OSError:
            pass
        time.sleep(3 * (attempt + 1))
    else:
        raise SystemExit(f"no reference returned for {doi}")
    text = re.sub(r"<[^>]+>", "", html.unescape(text))
    text = re.sub(r"\s+", " ", text).replace(" Portico.", "").replace(" In (Editor),", "")
    return text


def main():
    refs = {}
    found = {}
    for key, (query, family, year) in SEARCH.items():
        doi, title = search(query, family, year)
        print("found", key, doi, title[:80])
        found[key] = doi
        time.sleep(1)
    for key, doi in {**DOIS, **found}.items():
        refs[key] = {"doi": doi, "apa": apa(doi)}
        print(key, refs[key]["apa"][:100])
        time.sleep(1)
    OUT.write_text(json.dumps(refs, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
