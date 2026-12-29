"""Places named by the catalogue entries, and a lookup grid of places for any point of the map.

Inputs:  the two catalogue releases; the place sources of scripts/gazetteer.py in SRC_DIR (see
         scripts/fetch_place_sources.sh); scripts/inputs/datacite_geo.jsonl.gz (DataCite place names of biodiversity DOIs,
         written by scripts/harvest_datacite_geo.py); data/map/fp.bin.gz (footprints, from build_footprints.py).
Outputs: data/places/places.json       the places: key, name, kind, country, label point, bounding box, the places
                                        that contain it (physical and marine), and counts; the ecoregion table; the
                                        list of grid tiles.
         data/places/members.bin.gz     for each place in order, the entries that name it: uint32 count, then
                                        LEB128 varints of the differences between successive values
                                        (entry index * 16 + flags). Flags: 1 title or keywords, 2 description,
                                        4 DataCite place name, 8 footprint centre (small footprints only).
         data/places/tiles/X_Y.bin.gz   10-degree tiles of a 0.05-degree grid, 200 x 200 cells, west to east and north
                                        to south: six layers of uint16 (country, state, physical, marine, ecoregion,
                                        botanical area), each value the place (or table) index plus one, 0 for none.
                                        X counts tiles east from -180, Y south from 90.
         data/places/outlines.json.gz   simplified outlines of the places that entries name (for highlighting).
         data/places/eco01.bin.gz       the ecoregion layer at 0.1 degree: the value of the north-west 0.05-degree
                                        cell of each 0.1-degree cell, 1800 x 3600 uint16, north to south and west to
                                        east, for the biome and ecoregion layer of the map at small scales and for
                                        the ecoregion of climate cells in the niche comparison.
         work/place_matches_sample.csv  a random sample of matches for checking by eye (not published).
Rules:   gazetteer.RULES; a state counts only if its country is named in the same entry or the state name is
         distinctive (gazetteer.DISTINCTIVE_STATES); adjectives count in titles and keywords only; sentences of
         descriptions about funding or affiliations are skipped; overlapping matches keep the longest.
Run:     python3 scripts/build_places.py GEO_CSV BIO_CSV SRC_DIR DATACITE_JSONL
"""
import gzip
import json
import math
import random
import re
import sys
from collections import defaultdict

import ahocorasick
import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import MultiPolygon, Point, box as sbox
from shapely import simplify

import gazetteer as G
from common import ROOT, read_release

BIO_OFF = 300_000
from config import CENTRE_MAX_SIDE, PLACE_RES as RES, PLACE_TILE as TILE, VIEW_LINK, VIEW_MAIN_SHARE, VIEW_MIN_SHARE
NC, NR = int(360 / RES), int(180 / RES)
OUT = ROOT / "data/places"
F_TITLE, F_DESC, F_DCPLACE, F_COORD = 1, 2, 4, 8
WORD = re.compile(r"[A-Za-z0-9]")
APOSTROPHE_DIGIT = re.compile(r"['\u2019\u02b9\u2032\u00b4`]\s?\d")          # UK'37, UK’37, UKʹ37, UK′37, UK' 37
AUTHOR_INITIALS = re.compile(r"(?!U\.\s?S\.)[A-Z]\.(?:\s?-?[A-Z]\.)*(?:,|;|\s+and\b|\s+&|\s*\(|\s+\d{4})")  # J., N.R.; not U.S.A.
DIGITS_AFTER = {"UK": re.compile(r"\s?['\u2019\u02b9\u2032\u00b4`]?\s?37\b")}   # also UK 37, UK37 and UK '37


def boundary(text, start, end, join=True):
    """Whether text[start:end] stands as whole words: no letter or digit next to it, and no hyphen or apostrophe
    that joins it to a further word (Agri-environmental, Turkey's). With join, a name may follow a lower-case word
    without a space, as in flattened tables and run-together titles (PhyllanthaceaeYunnan, CentralBrazil,
    longusGulf of California); names of institutions and projects written that way are left out by the not_after
    rules of gazetteer.py (MeteoFrance, PhyloNorway)."""
    if start and (WORD.match(text[start - 1]) or (text[start - 1] in "-'" and start > 1 and WORD.match(text[start - 2]))):
        if not (join and text[start - 1].islower() and text[start].isupper()):
            return False
    if end < len(text) and (WORD.match(text[end]) or (text[end] == "-" and end + 1 < len(text) and WORD.match(text[end + 1]))):
        return False
    return True


def entry_index(eid):
    return int(eid[3:]) if eid.startswith("GDC") else BIO_OFF + int(eid[4:])


# ---------------------------------------------------------------- gazetteer and patterns
def load(src):
    cs = G.countries(f"{src}/ne_10m_admin_0_countries.geojson")
    a3_of = {c["iso2"]: c["a3"] for c in cs if c["iso2"]}
    st = G.states(f"{src}/ne_10m_admin_1_states_provinces.geojson", a3_of)
    ph = G.physical(f"{src}/ne_10m_geography_regions_polys.geojson")
    ma = G.marine(f"{src}/ne_10m_geography_marine_polys.geojson")
    eco = G.ecoregions(f"{src}/eco/Ecoregions2017.shp")
    return cs, st, ph, ma, eco


STOP_PHRASES = ["Gulf of Mexico", "Indian Ocean", "Atlantic Ocean", "Pacific Ocean", "Southern Ocean", "Arctic Ocean",
                "Mediterranean Sea", "North Sea", "Baltic Sea", "Red Sea", "Caribbean Sea", "South China Sea",
                "Bering Sea", "Coral Sea", "New England", "Lake Victoria", "Victoria Falls", "Victoria Island",
                "Washington DC", "Washington, DC", "Washington D.C.", "Washington, D.C.", "District of Columbia",
                "George Washington", "Jersey City", "New Jersey City", "Sierra Nevada", "Nevada de Santa Marta",
                "Indian Institute", "Chinese Academy", "Russian Academy", "Polish Academy", "Mexican Institute",
                "Brazilian Agricultural", "Japanese Society", "Turkish Red Crescent", "Isle of Man", "Columbia University",
                "University of Georgia", "Georgia Tech", "Virginia Tech", "Amazon Web Services", "Indian River",
                "Guinea pig", "Guinea pigs", "Wild Turkey", "Wild turkey", "wild Turkey", "Ocellated Turkey",
                "Brush Turkey", "Brush-turkey", "English Channel", "sub Saharan", "Sub Saharan", "sub Sahara",
                "United States Antarctic Program", "U.S. Antarctic Program", "United States Geological Survey"]
SIERRA_NEVADA_US = ["California", "Yosemite", "USA", "United States", "Sequoia", "Lake Tahoe"]


def build_patterns(cs, st, ph, ma, eco):
    """Places in one table, and the surface strings that name them (case-sensitive, matched on text without accents)."""
    places, pats = [], defaultdict(list)          # pats: surface -> [(place index, role)]

    def add_place(p):
        places.append(p)
        return len(places) - 1

    def add(surface, pi, role):
        for s in {surface, G.strip_accents(surface)}:
            s = s.strip()
            if len(s) >= 4 or role == "country":
                pats[G.strip_accents(s)].append((pi, role))

    a3_index = {}
    for c in cs:
        pi = add_place({"key": c["key"], "name": c["name"], "kind": "country", "a3": c["a3"], "geom": c["geom"], "label": c["label"]})
        a3_index[c["a3"]] = pi
        for n in c["names"]:
            add(n, pi, "country")
        for n in c["guarded"]:
            add(n, pi, "country")
    for adj, a3 in G.ADJECTIVES.items():
        if not a3.startswith("@") and a3 in a3_index:
            add(adj, a3_index[a3], "adjective")
    gb = {}
    for s in st:
        pi = add_place({"key": s["key"], "name": s["name"], "kind": "state", "a3": s["a3"], "geom": s["geom"], "label": s["label"]})
        if s["iso2"] == "GB":
            gb[s["name"]] = pi
        for n in s["names"]:
            add(n, pi, "state!" if n in s["distinctive"] else "state")
    for adj, a3 in G.ADJECTIVES.items():
        if a3.startswith("@") and a3[1:] in gb:
            add(adj, gb[a3[1:]], "adjective")
    for x in ph:
        pi = add_place({"key": x["key"], "name": x["name"], "kind": "physical", "a3": "", "geom": x["geom"], "label": x["label"]})
        for n in x["names"]:
            add(n, pi, "physical")
    for x in ma:
        pi = add_place({"key": x["key"], "name": x["name"], "kind": "marine", "a3": "", "geom": x["geom"], "label": x["label"]})
        for n in x["names"]:
            add(n, pi, "marine")
    eco_by_name = {e["name"]: e for e in eco}
    for name, members in G.ECO_GROUPS.items():
        if isinstance(members, str):
            continue
        from shapely.ops import unary_union
        g = unary_union([eco_by_name[m]["geom"] for m in members])
        pi = add_place({"key": "e:" + G.strip_accents(name), "name": name, "kind": "ecoregion", "a3": "", "geom": g,
                        "label": g.representative_point().coords[0], "eco": [eco_by_name[m]["eco_id"] for m in members]})
        add(name, pi, "physical")
        for alias, target in G.ECO_GROUPS.items():
            if target == "@" + name:
                add(alias, pi, "physical")
    for s in STOP_PHRASES:
        pats[G.strip_accents(s)].append((-1, "stop"))
    eco_ci = {}
    for e in eco:
        words = e["name"].split()
        if len(words) >= 2 and e["name"] not in G.ECO_GROUPS:
            eco_ci[G.strip_accents(e["name"]).lower()] = e
    return places, pats, eco_ci, a3_index


class Matcher:
    def __init__(self, places, pats, eco_ci):
        self.places, self.pats = places, pats
        self.A = ahocorasick.Automaton()
        for s, v in pats.items():
            self.A.add_word(s, (s, v))
        self.A.make_automaton()
        self.E = ahocorasick.Automaton()
        for s, e in eco_ci.items():
            self.E.add_word(s, (s, e))
        self.E.make_automaton()
        self.nb = {k: set(v) for k, v in G.RULES["not_before"].items()}
        # short words must stand alone (new, not renew); longer ones also end a word run together (avgBarro Colorado)
        self.na = {k: [re.compile((r"(?:^|[^a-z])" if len(w) < 5 else "") + re.escape(w) + r"[\s,]*$") for w in v]
                   for k, v in G.RULES["not_after"].items()}
        self.person = set(G.RULES["person_like"])
        self.feature = set(G.RULES["feature_words"])

    def spans(self, text, join=True):
        """Leftmost-longest whole-word matches: [(start, end, surface, [(place, role)])]."""
        found = []
        for end, (s, v) in self.A.iter(text):
            start = end - len(s) + 1
            if not boundary(text, start, end + 1, join):
                continue
            found.append((start, end + 1, s, v))
        found.sort(key=lambda t: (t[0], -(t[1] - t[0])))
        out, last = [], -1
        for t in found:
            if t[0] >= last:
                out.append(t)
                last = t[1]
        return out

    def next_word(self, text, end):
        """The word after a name and what separates them (station names join words by _)."""
        m = re.match(r"([\s,_]*)([A-Za-z][A-Za-z\-']*)", text[end:end + 40])
        return (m.group(2), m.group(1)) if m else ("", "")

    def match(self, text, segment, places_kind=None):
        """Places named in one text: {place index: role}; segment is 'title', 'desc' or 'dcplace'."""
        hits = {}
        for start, end, s, v in self.spans(text):
            if any(r == "stop" for _, r in v):
                continue
            nxt, sep = self.next_word(text, end)
            low = nxt.lower()
            head = low.split("-")[0]
            nb = set(self.nb.get(s, ()))
            if "," not in sep:              # the general rules do not reach across a comma (Brazil, river basin)
                if any(r == "adjective" for _, r in v):
                    nb |= self.nb["*adjective*"]
                if any(r in ("country", "state", "state!") for _, r in v):
                    nb |= self.nb["*place*"]
                if any(r == "country" for _, r in v):
                    nb |= self.nb["*country*"]
            if low in nb or head in nb:
                continue
            if APOSTROPHE_DIGIT.match(text[end:end + 4]) or (s in DIGITS_AFTER and DIGITS_AFTER[s].match(text[end:end + 6])):
                continue                    # an index such as UK'37, not the place
            before = G.strip_accents(text[max(0, start - 30):start]).lower()
            if any(rx.search(before) for rx in self.na.get(s, ())):
                continue
            # a personal name: the next word starts with a capital after a space (Chad Smith), or the name is a
            # surname in a list of authors (Guerrero, J., Smith, A.); a comma alone does not count (Montana, USA;
            # Kenya, E. amboseli), nor does an underscore (Kenya_CLEWS)
            authors = "," in sep and "_" not in sep and AUTHOR_INITIALS.match(text, end + len(sep))
            if s in self.person and nxt[:1].isupper() and nxt not in self.feature and (sep.isspace() or authors):
                continue
            if any(r == "country" for _, r in v):
                v = [(pi, r) for pi, r in v if r != "state" and r != "state!"]
            for pi, role in v:
                if role == "adjective" and segment != "title":
                    continue
                hits.setdefault(pi, role)
        if segment != "dcplace":
            low = G.strip_accents(text).lower()
            for end, (s, e) in self.E.iter(low):
                start = end - len(s) + 1
                if not boundary(low, start, end + 1):
                    continue
                hits.setdefault(("eco", e["eco_id"]), "eco")
        return hits


def resolve_context(hits, places, text, a3_named):
    """Apply the context rules: states need their country named (unless distinctive); Georgia, Washington, Victoria
    and the Sierra Nevada need words that place them."""
    out = {}
    for pi, role in hits.items():
        if isinstance(pi, tuple):
            out[pi] = role
            continue
        p = places[pi]
        if role == "state" and p["a3"] not in a3_named:
            continue
        out[pi] = role
    return out


def bounds(geom):
    """Bounds (w, s, e, n) of a place; for a place whose parts lie on both sides of the antimeridian (Fiji, Alaska,
    Russia) the narrower box that crosses it, written with west > east, when that box is narrower."""
    w, s, e, n = geom.bounds
    if e - w <= 180:
        return w, s, e, n
    parts = getattr(geom, "geoms", [geom])
    xs = [(b[0] + 360 if b[2] < 0 else b[0], b[2] + 360 if b[2] < 0 else b[2]) for b in (q.bounds for q in parts)]
    w2, e2 = min(x[0] for x in xs), max(x[1] for x in xs)
    if e2 - w2 < e - w:
        return (w2 - 360 if w2 > 180 else w2), s, (e2 - 360 if e2 > 180 else e2), n
    return w, s, e, n


def view_bounds(geom):
    """Box to zoom to a place: the bounds of its main group of parts, so that far islands (Tokelau for New Zealand, the
    overseas regions of France, Bouvet Island for Norway) do not set the view. Parts smaller than VIEW_MIN_SHARE of the
    area of the place are left out; from the largest part, the parts within VIEW_LINK degrees of the group join it, one
    after another; if the group holds less than VIEW_MAIN_SHARE of the area, all parts but the smallest are used.
    Areas are in square degrees times the cosine of the latitude of the part."""
    parts = [q for q in getattr(geom, "geoms", [geom]) if q.geom_type == "Polygon" and not q.is_empty]
    if len(parts) < 2:
        return bounds(geom)
    area = [q.area * math.cos(math.radians(q.centroid.y)) for q in parts]
    total = sum(area)
    keep = [i for i, a in enumerate(area) if a >= VIEW_MIN_SHARE * total] or [max(range(len(parts)), key=area.__getitem__)]
    box = {i: parts[i].bounds for i in keep}

    def gap(a, b):
        dy = max(0.0, max(a[1], b[1]) - min(a[3], b[3]))
        dx = min(max(0.0, max(a[0], b[0] + k) - min(a[2], b[2] + k)) for k in (-360, 0, 360))
        return max(dx, dy)
    group, todo = {max(keep, key=area.__getitem__)}, set(keep)
    todo -= group
    grew = True
    while grew and todo:
        near = {i for i in todo if any(gap(box[i], box[j]) <= VIEW_LINK for j in group)}
        grew = bool(near)
        group |= near
        todo -= near
    if sum(area[i] for i in group) < VIEW_MAIN_SHARE * total:
        group = set(keep)
    return bounds(MultiPolygon([parts[i] for i in sorted(group)]))


# ---------------------------------------------------------------- rasters
def rasterize(features, order_by_area=True):
    """features: [(value, shapely geometry)] -> uint16 grid NR x NC; smaller features drawn last win."""
    img = Image.new("I", (NC, NR), 0)
    dr = ImageDraw.Draw(img)
    feats = sorted(features, key=lambda t: -t[1].area) if order_by_area else features
    k = 1 / RES

    def ring(coords):
        return [((x + 180) * k, (90 - y) * k) for x, y in coords]
    for val, g in feats:
        polys = getattr(g, "geoms", [g])
        for poly in polys:
            if poly.geom_type != "Polygon" or poly.is_empty:
                continue
            dr.polygon(ring(poly.exterior.coords), fill=int(val))
            for h in poly.interiors:
                dr.polygon(ring(h.coords), fill=0)
    return np.asarray(img, dtype=np.int64).astype(np.uint16)


def write_tiles(layers):
    (OUT / "tiles").mkdir(parents=True, exist_ok=True)
    n = int(TILE / RES)
    names = []
    for ty in range(int(180 / TILE)):
        for tx in range(int(360 / TILE)):
            block = np.stack([L[ty * n:(ty + 1) * n, tx * n:(tx + 1) * n] for L in layers])
            if not block.any():
                continue
            (OUT / "tiles" / f"{tx}_{ty}.bin.gz").write_bytes(gzip.compress(block.astype("<u2").tobytes(), 9, mtime=0))
            names.append(f"{tx}_{ty}")
    return names


def leb128(values):
    out = bytearray()
    prev = 0
    for v in values:
        d = v - prev
        prev = v
        while True:
            b = d & 0x7F
            d >>= 7
            out.append(b | (0x80 if d else 0))
            if not d:
                break
    return bytes(out)


def main(geo_csv, bio_csv, src, dc_jsonl):
    G.check_rules()
    cs, st, ph, ma, eco = load(src)
    places, pats, eco_ci, a3_index = build_patterns(cs, st, ph, ma, eco)
    M = Matcher(places, pats, eco_ci)
    eco_place = {}                       # eco_id -> place index (created when an ecoregion is named)

    def eco_pi(e):
        if e["eco_id"] not in eco_place:
            places.append({"key": f"e:{e['eco_id']}", "name": e["name"], "kind": "ecoregion", "a3": "", "geom": e["geom"],
                           "label": e["geom"].representative_point().coords[0], "eco": [e["eco_id"]]})
            eco_place[e["eco_id"]] = len(places) - 1
        return eco_place[e["eco_id"]]
    eco_by_id = {e["eco_id"]: e for e in eco}

    # DataCite place names of the biodiversity DOIs
    dc_places = defaultdict(list)
    with (gzip.open(dc_jsonl, "rt") if str(dc_jsonl).endswith(".gz") else open(dc_jsonl)) as f:
        for line in f:
            r = json.loads(line)
            for gl in r.get("geolocations") or []:
                if gl.get("geolocationPlace"):
                    dc_places[r["doi"].lower()].append(gl["geolocationPlace"])

    us_georgia = next((i for i, p in enumerate(places) if p["kind"] == "state" and p["name"] == "Georgia" and p["a3"] == "USA"), None)
    sierra = next((i for i, p in enumerate(places) if p["key"] == "p:Sierra Nevada"), None)
    members = defaultdict(dict)          # place index -> {entry index: flags}
    sample = []
    cols = {"geo": ["entry_id", "title", "keywords", "description"], "bio": ["entry_id", "title", "description", "doi"]}
    for name, path in (("geo", geo_csv), ("bio", bio_csv)):
        df = read_release(path, name, cols[name])
        for row in df.itertuples(index=False):
            idx = entry_index(row.entry_id)
            title = row.title if isinstance(row.title, str) else ""
            kw = getattr(row, "keywords", "")
            kw = kw.replace(";", ",") if isinstance(kw, str) else ""
            desc = row.description if isinstance(row.description, str) else ""
            desc = " ".join(s for s in re.split(r"(?<=[.!?])\s+", desc[:4000]) if not G.FUNDING.search(s))
            segs = [("title", G.strip_accents(f"{title}. {kw}"), F_TITLE), ("desc", G.strip_accents(desc), F_DESC)]
            if name == "bio" and isinstance(row.doi, str):
                for pl in dc_places.get(row.doi.lower(), []):
                    segs.append(("dcplace", G.strip_accents(pl), F_DCPLACE))
            found = []
            for seg, text, flag in segs:
                if text.strip():
                    found.append((seg, text, flag, M.match(text, seg)))
            # countries named anywhere in the entry (for the context of states)
            a3_named = {places[pi]["a3"] for _, _, _, h in found for pi, role in h.items()
                        if not isinstance(pi, tuple) and role in ("country", "adjective")}
            alltext = " ".join(t for _, t, _, _ in found)
            for seg, text, flag, h in found:
                h = resolve_context(h, places, text, a3_named)
                h = {pi: role for pi, role in h.items() if isinstance(pi, tuple)
                     or not any(w in alltext for w in G.RULES["not_with"].get(places[pi]["name"], ()))}
                for pi, role in h.items():
                    if isinstance(pi, tuple):
                        pi = eco_pi(eco_by_id[pi[1]])
                    members[pi][idx] = members[pi].get(idx, 0) | flag
                    if random.random() < 0.002:
                        sample.append((row.entry_id, seg, places[pi]["name"], places[pi]["kind"], role, title[:160]))
            # context-dependent names
            if re.search(r"\bGeorgia\b", alltext):
                rule = G.RULES["needs_context"]["Georgia"]
                if any(w in alltext for w in rule["GEO"]):
                    members[a3_index["GEO"]][idx] = members[a3_index["GEO"]].get(idx, 0) | F_TITLE
                elif any(w in alltext for w in rule["US-GA"]) and us_georgia is not None:
                    members[us_georgia][idx] = members[us_georgia].get(idx, 0) | F_TITLE
            if sierra is not None and re.search(r"\bSierra Nevada\b", alltext) and any(w in alltext for w in SIERRA_NEVADA_US):
                members[sierra][idx] = members[sierra].get(idx, 0) | F_TITLE
    print("entries placed by name:", len({e for m in members.values() for e in m}), "pairs:", sum(len(m) for m in members.values()))

    # ---------------------------------------------------------- grid layers
    tdwg = G.load_geojson(f"{src}/tdwg_level3.geojson")
    td_rows = [[f["properties"]["LEVEL3_COD"], f["properties"]["LEVEL3_NAM"], f["properties"]["LEVEL2_COD"],
                f["properties"]["LEVEL1_COD"]] for f in tdwg]
    kinds = ["country", "state", "physical", "marine"]
    layers = [rasterize([(i + 1, p["geom"]) for i, p in enumerate(places) if p["kind"] == k]) for k in kinds]
    eco_rows = [[e["eco_id"], e["name"], e["biome"], e["realm"], e["nnh"], e["color"]] for e in eco]
    layers.append(rasterize([(i + 1, e["geom"]) for i, e in enumerate(eco)]))
    layers.append(rasterize([(i + 1, G.geom(f)) for i, f in enumerate(tdwg)]))
    tiles = write_tiles(layers)
    print("tiles", len(tiles))
    (OUT / "eco01.bin.gz").write_bytes(gzip.compress(np.ascontiguousarray(layers[4][::2, ::2]).astype("<u2").tobytes(), 9, mtime=0))

    # footprint centres: each small footprint (of an entry with several, each of them) counts for the country, state
    # and physical region at its centre
    raw = np.frombuffer(gzip.decompress((ROOT / "data/map/fp.bin.gz").read_bytes()), dtype=[("c", "<i4", 4), ("i", "<u4")])
    for (w, s, e, n), idx in zip(raw["c"], raw["i"]):
        idx = int(idx)
        w, s, e, n = w / 1e5, s / 1e5, e / 1e5, n / 1e5
        width = e - w if e >= w else e + 360 - w
        if max(width, n - s) > CENTRE_MAX_SIDE:
            continue
        lon = (w + width / 2 + 180) % 360 - 180
        lat = (s + n) / 2
        c, r = min(NC - 1, int((lon + 180) / RES)), min(NR - 1, int((90 - lat) / RES))
        for L in layers[:3]:
            v = int(L[r, c])
            if v:
                members[v - 1][idx] = members[v - 1].get(idx, 0) | F_COORD

    # containment of physical and marine places (for the list of places at a point)
    from shapely.strtree import STRtree
    parents = {}
    for k in ("physical", "marine"):
        group = [(i, p) for i, p in enumerate(places) if p["kind"] == k]
        tree = STRtree([p["geom"] for _, p in group])
        for i, p in group:
            a = p["geom"].area
            if not a:
                continue
            ps = [group[j][0] for j in tree.query(p["geom"]) if group[j][0] != i and group[j][1]["geom"].area > a
                  and p["geom"].intersection(group[j][1]["geom"]).area > 0.8 * a]
            if ps:
                parents[i] = sorted(ps)

    # ---------------------------------------------------------- outputs
    OUT.mkdir(parents=True, exist_ok=True)
    order = list(range(len(places)))
    rows = []
    for i in order:
        p = places[i]
        w, s, e, n = view_bounds(p["geom"])
        rows.append([p["key"], p["name"], p["kind"], p["a3"], round(p["label"][0], 3), round(p["label"][1], 3),
                     round(w, 3), round(s, 3), round(e, 3), round(n, 3), parents.get(i, []),
                     sum(1 for f in members.get(i, {}).values() if f & 7), len(members.get(i, {})), p.get("eco", [])])
    meta = {"res": RES, "tile": TILE, "layers": kinds + ["ecoregion", "botanical"], "fields":
            ["key", "name", "kind", "country", "label_lon", "label_lat", "west", "south", "east", "north", "parents",
             "named", "located", "eco_ids"], "places": rows, "eco": eco_rows, "tdwg": td_rows, "tiles": tiles,
            "flags": {"title": F_TITLE, "description": F_DESC, "datacite_place": F_DCPLACE, "footprint_centre": F_COORD}}
    with open(OUT / "places.json", "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    buf = bytearray()
    for i in order:
        vals = sorted(e * 16 + fl for e, fl in members.get(i, {}).items())
        buf += len(vals).to_bytes(4, "little") + leb128(vals)
    (OUT / "members.bin.gz").write_bytes(gzip.compress(bytes(buf), 9, mtime=0))
    outl = {}
    for i in order:
        p = places[i]
        if not members.get(i) and p["kind"] != "country":
            continue
        g = simplify(p["geom"], 0.02 if p["kind"] in ("country", "state") else 0.05, preserve_topology=True)
        rings = []
        for poly in getattr(g, "geoms", [g]):
            if poly.geom_type != "Polygon" or poly.area < 1e-4:
                continue
            pts = np.round(np.asarray(poly.exterior.coords) * 100).astype(int)
            d = np.vstack([pts[:1], np.diff(pts, axis=0)])
            rings.append(d.ravel().tolist())
        outl[p["key"]] = rings
    (OUT / "outlines.json.gz").write_bytes(gzip.compress(json.dumps(outl, separators=(",", ":")).encode(), 9, mtime=0))
    (ROOT / "work").mkdir(exist_ok=True)
    with open(ROOT / "work/place_matches_sample.csv", "w", encoding="utf-8") as f:
        f.write("entry_id,segment,place,kind,role,title\n")
        for r in sorted(sample):
            f.write(",".join('"' + str(x).replace('"', "'") + '"' for x in r) + "\n")
    by_kind = defaultdict(int)
    for i, m in members.items():
        by_kind[places[i]["kind"]] += len(m)
    print("places", len(places), "pairs by kind", dict(by_kind), "sample rows", len(sample))


if __name__ == "__main__":
    random.seed(1)
    main(*sys.argv[1:5])
