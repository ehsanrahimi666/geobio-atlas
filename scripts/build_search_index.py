"""Build the static search index of GeoBio Atlas from the two catalogue releases.

Inputs (paths given on the command line, checked against the release checksums):
  geodata catalogue 1.0.0, catalogue.csv.gz (Zenodo 10.5281/zenodo.25416037)
  biodiversity catalogue 1.0.1, catalogue.csv.gz (Zenodo 10.5281/zenodo.25175188)
  scripts/inputs/known_issues.csv, entries with a documented problem (see common.py)
Outputs (under data/):
  search/meta.json            code lists, field layout and index parameters
  search/attr.bin.gz          4 bytes per entry: flags, year code, licence and access, rank score
  search/tags.bin.gz          uint32 per entry: themes (geospatial) or taxon groups (biodiversity), as bits
  search/types.bin.gz         uint16 per entry: data types, as bits
  search/regions.bin.gz       uint32 per entry: continents and oceans, as bits
  search/tok/NNN.json         512 buckets of postings: token -> base64 varint gaps (title | other fields)
  search/suggest.json.gz      words and phrases of titles with their counts, for suggestions while typing; names written
                              with inner capitals (CropPol, EuPPollNet) are kept from one title on, with their spelling
  rec/NNNN.json.gz            records in blocks of 512 entries (small blocks keep a page of results light)
Buckets and blocks of a previous build are removed first. E-mail addresses in creators and titles are not copied. Entries listed as out of scope in known_issues.csv get no core-set bonus
in the ranking.
An entry's index is the number of its GDC identifier (geospatial) or 300000 plus the number of its
BDC identifier (biodiversity), so identifiers and indices convert without a lookup table.
Run: python3 scripts/build_search_index.py GEO_CSV BIO_CSV
"""
import base64
import collections
import gzip
import json
import math
import re
import sys
import unicodedata

import numpy as np
import pandas as pd

from common import BOX_FLAGS, ROOT, boxes, clean_host, flags, items, read_release

BIO_OFF, SHARD, BUCKETS = 300_000, 512, 512
OUT = ROOT / "data"
STOP = set("""a an the of and or in on at to for from by with without as is are was were be been this that these
those its it into over under between during after before per via vs de la le les des du et el en y del der die und
von im da do dos das al""".split())

LICENCES = ["not stated", "CC0 or public domain", "CC BY", "CC BY-NC", "other open licence", "OGL",
            "proprietary or restricted", "other"]
LIC_MAP = {"not stated": 0, "CC0 or public domain": 1, "CC0": 1, "CC BY (any)": 2, "CC BY-NC (any)": 3,
           "other open licence": 4, "OGL": 5, "proprietary or restricted": 6, "other": 7}
ACCESS = ["see link", "open download", "web service", "free registration", "cloud platform",
          "restricted or embargoed", "closed", "conditions apply", "on request", "view online", "registration"]
ACC_MAP = {"see link": 0, "open download": 1, "open_download": 1, "web service": 2, "free registration": 3,
           "registration": 10, "cloud platform": 4, "restricted or embargoed": 5, "restricted": 5, "embargoed": 5,
           "closed": 6, "conditions": 7, "licence_form": 7, "data_request": 8, "view_online": 9}
EXTENTS = ["not stated", "regional", "multi-continent", "global", "continental", "national"]
GROUP_WORDS = {
    "vascular_plants": "vascular plants plant tracheophyta", "multi_taxon": "multi taxon",
    "algae_protists": "algae alga protists protist", "other_insects": "insects insecta",
    "fishes": "fishes fish", "mammals": "mammals mammalia", "other_invertebrates": "invertebrates",
    "birds": "birds aves avian", "fungi_lichens": "fungi fungus lichens", "cnidarians": "cnidarians cnidaria",
    "molluscs": "molluscs mollusca mollusks", "reptiles": "reptiles reptilia", "bees": "bees insects",
    "microorganisms": "microorganisms", "crustaceans": "crustaceans crustacea",
    "amphibians": "amphibians amphibia", "butterflies_moths": "butterflies moths lepidoptera insects",
    "beetles": "beetles coleoptera insects", "arachnids": "arachnids arachnida spiders",
    "pollinators": "pollinators", "bryophytes": "bryophytes mosses"}


def stem(t):
    """Plural folding; mirrored exactly by stem() in assets/js/core.js."""
    if len(t) > 4 and t.endswith("ies"):
        return t[:-3] + "y"
    if len(t) > 4 and (t.endswith("ches") or t.endswith("shes") or t.endswith("sses") or t.endswith("xes")):
        return t[:-2]
    if len(t) > 3 and t.endswith("s") and not t.endswith(("ss", "us", "is")):
        return t[:-1]
    return t


def tokens(text):
    """Lower case, accents removed, alphanumeric runs; mirrored by tokens() in assets/js/core.js."""
    text = unicodedata.normalize("NFKD", str(text).lower())
    text = re.sub(r"[\u0300-\u036f]", "", text)
    out = []
    for t in re.findall(r"[a-z0-9]+", text):
        if len(t) < 2 or t in STOP or (t.isdigit() and len(t) != 4):
            continue
        out.append(stem(t))
    return out


def fnv(token):
    """32-bit FNV-1a hash of the UTF-8 token; mirrored by fnv() in assets/js/core.js."""
    h = 0x811C9DC5
    for b in token.encode("utf-8"):
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h


def varint_b64(sorted_ids):
    out, prev = bytearray(), 0
    for v in sorted_ids:
        d, prev = v - prev, v
        while d >= 0x80:
            out.append((d & 0x7F) | 0x80)
            d >>= 7
        out.append(d)
    return base64.b64encode(bytes(out)).decode("ascii")


EMAIL = re.compile(r"[<(\[]?\s*[\w.+-]+@[\w-]+(?:\.[\w-]+)+\s*[>)\]]?")


def no_email(text):
    """Text without e-mail addresses (and the brackets around them), with spaces tidied."""
    t = EMAIL.sub(" ", text)
    t = re.sub(r"\(\s*\)|\[\s*\]|<\s*>", " ", t)
    t = re.sub(r"\s+([;,.])", r"\1", t)
    return re.sub(r"\s+", " ", t).strip(" ;,")


def paper_dois(v):
    """DOIs of the papers that the catalogue links to an entry (related_paper_dois), at most ten."""
    if not isinstance(v, str):
        return []
    out = []
    for d in re.split(r"[;\s]+", v):
        d = d.strip().lower()
        if d.startswith("10.") and "/" in d and d not in out:
            out.append(d)
    return out[:10]


from config import SUGGEST_MAX, SUGGEST_MIN  # noqa: E402

REGION_ALIAS = {"Antarctic Ocean": "Southern Ocean"}   # the biodiversity release uses both names for one ocean
NAME_WORD = re.compile(r"\b[A-Za-z][a-z]*[A-Z][A-Za-z0-9]*\b")   # names of datasets and projects, such as CropPol


def suggest_terms(titles):
    """Words of the titles, and phrases of two or three words, with the number of titles that hold them. Phrases do
    not start or end with a stop word. Words written with a capital after the first letter and a lower-case letter
    (dataset and project names) are kept whatever their number of titles, with their most common spelling as a
    third value."""
    counts, forms = collections.Counter(), collections.defaultdict(collections.Counter)
    for t in titles:
        for w in set(NAME_WORD.findall(t)):
            if len(w) >= 4 and re.search(r"[a-z]", w) and re.search(r"[A-Z]", w[1:]):
                forms[w.lower()][w] += 1
        text = unicodedata.normalize("NFKD", t.lower())
        text = re.sub(r"[\u0300-\u036f]", "", text)
        words = re.findall(r"[a-z][a-z0-9\-']*[a-z0-9]|[a-z]", text)
        seen = set()
        for n in (1, 2, 3):
            for k in range(len(words) - n + 1):
                w = words[k:k + n]
                if w[0] in STOP or w[-1] in STOP or len(w[0]) < 3 or len(w[-1]) < 2:
                    continue
                seen.add(" ".join(w))
        counts.update(seen)
    out = []
    for n in (1, 2, 3):
        terms = [(t, c) for t, c in counts.items() if t.count(" ") == n - 1 and c >= SUGGEST_MIN[n]]
        out += sorted(terms, key=lambda x: (-x[1], x[0]))[:SUGGEST_MAX[n]]
    have = {t for t, _ in out}
    out += [(k, counts[k]) for k in forms if k not in have and counts.get(k)]
    spelled = {k: f.most_common(1)[0][0] for k, f in forms.items()}
    return [[t, c, spelled[t]] if t in spelled and spelled[t] != t else [t, c] for t, c in sorted(out, key=lambda x: (-x[1], x[0]))]


def codes(values):
    """Sorted code list with the empty value first, so that a missing value keeps code 0."""
    u = [""] + sorted({v for v in values if v})
    return u, {v: i for i, v in enumerate(u)}


def main(geo_csv, bio_csv):
    geo, bio = read_release(geo_csv, "geo"), read_release(bio_csv, "bio")
    print("read", geo.shape, bio.shape)
    bx = boxes(geo)
    flag = flags(geo, bio, bx)
    W, S, E, N_ = (bx[k].to_numpy() for k in ("w", "s", "e", "n"))
    geo["host"] = geo["host"].map(clean_host)
    bio["repository"] = bio["repository"].map(clean_host)

    themes = [t for t, _ in collections.Counter(x for v in geo["themes"] for x in items(v)).most_common()]
    groups = [t for t, _ in collections.Counter(x for v in bio["groups"] for x in items(v)).most_common()]
    gtypes = [t for t, _ in collections.Counter(x for v in geo["data_types"] for x in items(v)).most_common()]
    btypes = [t for t, _ in collections.Counter(x for v in bio["data_types"] for x in items(v)).most_common()]
    regions = ["Africa", "Antarctica", "Asia", "Europe", "North America", "Oceania", "South America", "oceans"]
    regions += sorted({REGION_ALIAS.get(x, x) for v in bio["regions"] for x in items(v)} - set(regions))
    realms = ["terrestrial", "marine", "freshwater"]
    hosts, hi = codes(geo["host"])
    repos, ri = codes(bio["repository"])
    gclass, gci = codes(geo["record_class"])
    bclass, bci = codes(bio["record_class"])
    resl, rli = codes(geo["resolution_class"])
    TI, GI = {t: i for i, t in enumerate(themes)}, {t: i for i, t in enumerate(groups)}
    YG, YB = {t: i for i, t in enumerate(gtypes)}, {t: i for i, t in enumerate(btypes)}
    RG = {t: i for i, t in enumerate(regions)}

    n_bio_max = int(bio["entry_id"].str[4:].astype(int).max())
    N = BIO_OFF + n_bio_max + 1
    attr = np.zeros((N, 4), dtype=np.uint8)
    tags = np.zeros(N, dtype=np.uint32)
    types = np.zeros(N, dtype=np.uint16)
    regs = np.zeros(N, dtype=np.uint32)
    records = {}
    title_post, extra_post = collections.defaultdict(list), collections.defaultdict(list)

    def mask(vals, index):
        m = 0
        for v in vals:
            if v in index:
                m |= 1 << index[v]
        return m

    def num(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return math.nan

    def link(u):
        return "d:" + u[16:] if isinstance(u, str) and u.startswith("https://doi.org/") else (u or "")

    def creators(c):
        return "" if pd.isna(c) else no_email(str(c))[:160]

    def score(core, cit, year):
        s = 100 * core + min(60.0, 12 * math.log10(1 + (0 if math.isnan(cit) else cit)))
        if not math.isnan(year) and 2000 <= year <= 2026:
            s += (year - 2000) * 0.5
        return int(min(255, s))

    def year_code(year):
        return 0 if math.isnan(year) else int(min(255, max(1, year - 1899)))

    assert max(int(e[3:]) for e in geo["entry_id"]) < BIO_OFF, "geospatial entry numbers reach the biodiversity offset"
    for cat, df in [(1, geo), (2, bio)]:
        for pos, r in enumerate(df.itertuples(index=False)):
            idx = int(r.entry_id[3:]) if cat == 1 else BIO_OFF + int(r.entry_id[4:])
            year, cit, core = num(r.year), num(r.citations), int(r.core == "True")
            odd_year = int(r.year_flag == "implausible year")   # flagged by the catalogue, left as published
            if odd_year:
                year = math.nan
            kinds, issue = flag.get(r.entry_id, (frozenset(), ""))
            ext = EXTENTS.index(r.extent) if r.extent in EXTENTS else 0
            lic, acc = LIC_MAP.get(r.licence_class, 7), ACC_MAP.get(r.access_route, 0)
            rg = mask([REGION_ALIAS.get(x, x) for x in items(r.regions)], RG)
            if cat == 1 and kinds & BOX_FLAGS and r.region_basis == "coordinates":
                rg = 0              # regions derived from a box that is left out as wrong or a placeholder
            rank_core = 0 if "out_of_scope" in kinds else core
            attr[idx] = [cat | (core << 2) | (ext << 3), year_code(year), lic | (acc << 4), score(rank_core, cit, year)]
            regs[idx] = rg
            title = no_email(str(r.title))
            if cat == 1:
                th, dt = items(r.themes), items(r.data_types)
                tags[idx], types[idx] = mask(th, TI), mask(dt, YG)
                has_box = bool(bx["has_box"].iat[pos])
                box = [round(float(v), 2) for v in (W[pos], S[pos], E[pos], N_[pos])] if has_box else 0
                ps, pe = r.period_start, r.period_end
                records[idx] = [title[:140], creators(r.creators), "" if pd.isna(r.year) else r.year,
                                hi[r.host], gci[r.record_class], int(tags[idx]),
                                int(types[idx]), rli[r.resolution_class], "" if pd.isna(ps) else f"{ps}–{pe}",
                                lic, acc, link(r.link), box, core,
                                0 if math.isnan(cit) else int(cit), ext, rg, odd_year, issue,
                                int(bool(bx["placeholder"].iat[pos])), paper_dois(r.related_paper_dois)]
                extra = " ".join([str(r.keywords) if not pd.isna(r.keywords) else "", " ".join(th), " ".join(dt),
                                  str(r.host) if not pd.isna(r.host) else "", " ".join(items(r.regions))])
            else:
                gr, dt, rl = items(r.groups), items(r.data_types), items(r.realms)
                tags[idx], types[idx] = mask(gr, GI), mask(dt, YB)
                records[idx] = [title[:140], creators(r.creators), "" if pd.isna(r.year) else r.year,
                                ri[r.repository], bci[r.record_class],
                                int(tags[idx]), int(types[idx]), mask(rl, {k: i for i, k in enumerate(realms)}),
                                rg, lic, acc, link(r.link), core, 0 if math.isnan(cit) else int(cit), ext, odd_year,
                                issue, r.tier, paper_dois(r.related_paper_dois)]
                extra = " ".join([" ".join(GROUP_WORDS.get(g, g.replace("_", " ")) for g in gr),
                                  " ".join(t.replace("_", " ") for t in dt if t != "unclassified"),
                                  " ".join(x for x in rl if x != "not stated"),
                                  str(r.repository) if not pd.isna(r.repository) else "", " ".join(items(r.regions))])
            tt = set(tokens(title))
            for t in tt:
                title_post[t].append(idx)
            for t in set(tokens(extra)) - tt:
                extra_post[t].append(idx)

    n_entries = len(geo) + len(bio)
    df = collections.Counter({t: len(v) for t, v in title_post.items()})
    for t, v in extra_post.items():
        df[t] += len(v)
    protected = set(tokens(" ".join(list(GROUP_WORDS.values()) + themes + gtypes + regions + realms +
                                    [t.replace("_", " ") for t in btypes])))
    frequent = sorted(t for t, c in df.items() if c > 0.3 * n_entries and t not in protected)
    buckets = collections.defaultdict(dict)
    for t in set(title_post) | set(extra_post):
        if t in frequent:
            continue
        buckets[fnv(t) % BUCKETS][t] = varint_b64(sorted(title_post.get(t, []))) + "|" + \
            varint_b64(sorted(extra_post.get(t, [])))

    (OUT / "search" / "tok").mkdir(parents=True, exist_ok=True)
    (OUT / "rec").mkdir(parents=True, exist_ok=True)
    for old in [*(OUT / "search" / "tok").glob("*.json"), *(OUT / "rec").glob("*.json.gz")]:
        old.unlink()
    for b in range(BUCKETS):
        with open(OUT / "search" / "tok" / f"{b:03d}.json", "w") as f:
            json.dump(buckets.get(b, {}), f, separators=(",", ":"), sort_keys=True)
    for name, arr in [("attr", attr), ("tags", tags), ("types", types), ("regions", regs)]:
        with open(OUT / "search" / f"{name}.bin.gz", "wb") as f:
            f.write(gzip.compress(arr.astype(arr.dtype.newbyteorder("<")).tobytes(), mtime=0))
    shards = collections.defaultdict(dict)
    for idx, rec in records.items():
        shards[idx // SHARD][idx % SHARD] = rec
    for s, recs in shards.items():
        body = json.dumps(recs, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")
        with open(OUT / "rec" / f"{s:04d}.json.gz", "wb") as f:
            f.write(gzip.compress(body, mtime=0))
    meta = {
        "n": N, "bio_offset": BIO_OFF, "shard": SHARD, "buckets": BUCKETS, "stop": sorted(STOP),
        "frequent": frequent, "entries": {"geo": len(geo), "bio": len(bio)},
        "releases": {"geo": "10.5281/zenodo.25416037", "bio": "10.5281/zenodo.25175188"},
        "themes": themes, "groups": groups, "geo_types": gtypes, "bio_types": btypes, "regions": regions,
        "realms": realms, "licences": LICENCES, "access": ACCESS, "extents": EXTENTS,
        "hosts": hosts, "repos": repos, "geo_classes": gclass, "bio_classes": bclass, "resolution": resl,
        "geo_fields": ["title", "creators", "year", "host", "class", "themes", "types", "resolution", "period",
                       "licence", "access", "link", "bbox", "core", "citations", "extent", "regions", "implausible_year",
                       "issue", "placeholder_box", "papers"],
        "bio_fields": ["title", "creators", "year", "repository", "class", "groups", "types", "realms", "regions",
                       "licence", "access", "link", "core", "citations", "extent", "implausible_year", "issue", "tier",
                       "papers"],
        "flagged": {k: sum(1 for v in flag.values() if k in v[0]) for k in sorted({x for v in flag.values() for x in v[0]})},
    }
    with open(OUT / "search" / "meta.json", "w") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    terms = suggest_terms(no_email(t) if isinstance(t, str) else "" for t in pd.concat([geo["title"], bio["title"]]))
    (OUT / "search" / "suggest.json.gz").write_bytes(gzip.compress(json.dumps(
        terms, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
    print("entries", n_entries, "index size", N, "tokens", sum(len(b) for b in buckets.values()),
          "frequent tokens dropped", frequent, "shards", len(shards), "suggestion terms", len(terms))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
