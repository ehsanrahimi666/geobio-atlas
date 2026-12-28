"""Draw a random sample of the places matched in the text of catalogue entries, for reading.

Each row is one match: an entry and a place (country, state or province, landform, sea or ecoregion) named in its title
or keywords, its description or its DataCite record (data/places, written by build_places.py). The sample is the
config.PRECISION_SAMPLE matches with the smallest SHA-1 hash of seed, entry and place (config.PRECISION_SEED), a
random sample that keeps its rows when other matches are added or removed by a change of the rules.
A reader fills the column verdict: correct (the data come from the named place or cover it), wrong (the name refers to
something else: a species, a person, an institution, a ship, a different place) or unclear; and a short note. Verdicts
already in the file are kept for the same entry and place, so that a rebuild keeps the reading; new rows have none.
build_location_stats.py reads the verdict counts for the About page.
Inputs:  the two catalogue releases; data/places/places.json and members.bin.gz; scripts/inputs/datacite_geo.jsonl.gz.
Output:  scripts/checks/place_precision.csv
Run:     python3 scripts/check_place_precision.py GEO_CSV BIO_CSV
"""
import csv
import gzip
import hashlib
import json
import re
import sys
import unicodedata

from build_location_stats import entry_index, members
from common import ROOT, read_release
from config import PRECISION_SAMPLE, PRECISION_SEED

OUT = ROOT / "scripts/checks/place_precision.csv"
FIELDS = ["entry_id", "place_key", "place", "kind", "named_in", "title", "context", "verdict", "note"]


def fold(s):
    return unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()


def context(text, name, width=160):
    """The part of a text around the first word that starts like the place name (its first five letters)."""
    if not isinstance(text, str) or not text:
        return ""
    stem = re.escape(fold(name)[:5])
    m = re.search(r"\b" + stem, fold(text))
    if not m:
        return text[:width * 2]
    a = max(0, m.start() - width)
    return ("…" if a else "") + text[a:m.start() + width] + "…"


def main(geo_csv, bio_csv):
    P = json.load(open(ROOT / "data/places/places.json", encoding="utf-8"))
    M = members(P)
    pairs = [(v >> 4, p, v & 7) for p, vals in enumerate(M) for v in vals if v & 7]
    key = lambda t: hashlib.sha1(f"{PRECISION_SEED}:{t[0]}:{P['places'][t[1]][0]}".encode()).hexdigest()
    pairs = sorted(sorted(pairs, key=key)[:PRECISION_SAMPLE])
    sample = range(len(pairs))
    cols = ["entry_id", "title", "keywords", "description"]
    text = {}
    for path, cat in ((geo_csv, "geo"), (bio_csv, "bio")):
        df = read_release(path, cat, [c for c in cols if c != "keywords" or cat == "geo"])
        for r in df.itertuples(index=False):
            text[entry_index(r.entry_id)] = (r.entry_id, r.title, getattr(r, "keywords", ""), r.description)
    wanted = {text[pairs[k][0]][0] for k in sample}
    dc = {}
    by_doi = {}
    for df in (read_release(bio_csv, "bio", ["entry_id", "doi"]),):
        for e, d in zip(df["entry_id"], df["doi"]):
            if e in wanted and isinstance(d, str):
                by_doi[d.strip().lower()] = e
    with gzip.open(ROOT / "scripts/inputs/datacite_geo.jsonl.gz", "rt") as f:
        for line in f:
            r = json.loads(line)
            if r["doi"].lower() in by_doi:
                dc[by_doi[r["doi"].lower()]] = "; ".join(g.get("geolocationPlace") or "" for g in r.get("geolocations") or [])
    old = {}
    if OUT.exists():
        old = {(r["entry_id"], r["place_key"]): r for r in csv.DictReader(open(OUT, encoding="utf-8"))}
    rows = []
    for k in sample:
        i, p, flags = pairs[k]
        eid, title, kw, desc = text[i]
        key, name, kind = P["places"][p][0], P["places"][p][1], P["places"][p][2]
        where = [w for b, w in ((1, "title or keywords"), (2, "description"), (4, "DataCite place")) if flags & b]
        ctx = " | ".join(x for x in (context(kw, name) if flags & 1 and isinstance(kw, str) and fold(name)[:5] in fold(kw) else "",
                                      context(desc, name) if flags & 2 else "", dc.get(eid, "") if flags & 4 else "") if x)
        prev = old.get((eid, key), {})
        rows.append({"entry_id": eid, "place_key": key, "place": name, "kind": kind, "named_in": "; ".join(where),
                     "title": title, "context": ctx[:700], "verdict": prev.get("verdict", ""), "note": prev.get("note", "")})
    OUT.parent.mkdir(exist_ok=True)
    with open(OUT, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    done = [r["verdict"] for r in rows if r["verdict"]]
    print("sample", len(rows), "read", len(done),
          {v: done.count(v) for v in ("correct", "wrong", "unclear")})


if __name__ == "__main__":
    main(*sys.argv[1:3])
