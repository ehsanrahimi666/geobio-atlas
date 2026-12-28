"""Harvest DataCite geoLocations (place names, points and boxes) for the DOIs of the biodiversity catalogue 1.0.1.

Uses the DataCite GraphQL API (https://api.datacite.org/graphql) with one aliased work(id:) lookup per DOI, 300 DOIs
per request. Only DOIs registered with DataCite (a DataCite client in the release) are queried; repositories whose
random sample of 100 DOIs held no geoLocations are skipped (SKIP). Writes WORK_DIR/datacite_geo.jsonl (one line per DOI
with geoLocations) and WORK_DIR/datacite_done.txt (batches finished, so that a stopped run can resume). The harvest of
28 December 2026 is kept, gzipped, as scripts/inputs/datacite_geo.jsonl.gz, and the build reads that file.
Run: python3 scripts/harvest_datacite_geo.py BIO_CATALOGUE_CSV_GZ WORK_DIR
"""
import concurrent.futures as cf
import json
import os
import sys
import threading
import time

import pandas as pd
import requests

CAT, WORK = sys.argv[1], sys.argv[2]
OUT, DONE = os.path.join(WORK, "datacite_geo.jsonl"), os.path.join(WORK, "datacite_done.txt")
SKIP = {"figshare.ars", "edi.edi", "bl.mendeley", "usgs.prod", "cnic.sciencedb", "cbg.datasets", "phbi.repo"}
G = ("geolocations{geolocationPlace geolocationPoint{pointLatitude pointLongitude} "
     "geolocationBox{westBoundLongitude eastBoundLongitude southBoundLatitude northBoundLatitude}}")
BATCH, WORKERS = 300, 4

d = pd.read_csv(CAT, usecols=["doi", "client"], low_memory=False)
d = d[d.doi.notna() & d.client.notna() & ~d.client.isin(SKIP)]
dois = sorted(set(d.doi.str.strip().str.lower()))
batches = [dois[k:k + BATCH] for k in range(0, len(dois), BATCH)]
done = set(open(DONE).read().split()) if os.path.exists(DONE) else set()
lock = threading.Lock()
print(f"{len(dois)} DOIs in {len(batches)} batches; {len(done)} batches already done", flush=True)

def query(batch):
    q = "query{" + " ".join(f'a{k}: work(id:{json.dumps(x)}){{doi {G}}}' for k, x in enumerate(batch)) + "}"
    for attempt in range(6):
        try:
            r = requests.post("https://api.datacite.org/graphql", json={"query": q}, timeout=300)
            if r.status_code == 200:
                return r.json().get("data") or {}
            time.sleep(10 * (attempt + 1))
        except requests.RequestException:
            time.sleep(10 * (attempt + 1))
    raise RuntimeError("batch failed after retries")

def work(k):
    if str(k) in done:
        return 0
    data = query(batches[k])
    rows = [v for v in data.values() if v and v.get("geolocations")]
    with lock:
        with open(OUT, "a") as f:
            for v in rows:
                f.write(json.dumps(v) + "\n")
        with open(DONE, "a") as f:
            f.write(f"{k}\n")
    return len(rows)

t0, n = time.time(), 0
with cf.ThreadPoolExecutor(WORKERS) as ex:
    futs = {ex.submit(work, k): k for k in range(len(batches))}
    for i, fu in enumerate(cf.as_completed(futs)):
        try:
            n += fu.result()
        except Exception as e:
            print("batch", futs[fu], "failed:", e, flush=True)
        if i % 25 == 0:
            print(f"{i + 1}/{len(batches)} batches, {n} DOIs with geoLocations, {time.time() - t0:.0f} s", flush=True)
print(f"finished: {n} DOIs with geoLocations in {time.time() - t0:.0f} s", flush=True)
