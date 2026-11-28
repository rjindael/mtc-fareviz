#!/usr/bin/env python3
"""Build data.js for the BART Fare Visualizer from BART's official GTFS feed.

Usage:
    python3 tools/build_data.py            # downloads the feed if data/google_transit.zip is missing
    python3 tools/build_data.py --refresh  # always re-download

Uses only the Python standard library. Writes ./data.js, which index.html loads.

What comes from the feed:
  * The fare for every origin/destination pair and every rider category
    (fare_attributes.txt, fare_rules.txt, fare_rider_categories.txt).
  * Track distance between adjacent stations, measured along the route shapes
    (shapes.txt), used to estimate trip miles.

Component amounts (transbay, Daly City, San Mateo County, SFO and OAK premiums)
are estimated from the official fare table itself. Totals are always taken
straight from the table, so the estimates never change what a trip costs.
"""
import csv, io, json, math, os, statistics, sys, urllib.request, zipfile, heapq
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FEED_URL = "https://www.bart.gov/dev/schedules/google_transit.zip"
FEED_PATH = os.path.join(ROOT, "data", "google_transit.zip")
OUT_PATH = os.path.join(ROOT, "data.js")

# Station order along each line (topology only; drawing coordinates live in app.js).
LINES = {
    "yellow": ["ANTC", "PCTR", "PITT", "NCON", "CONC", "PHIL", "WCRK", "LAFY", "ORIN", "ROCK", "MCAR",
               "19TH", "12TH", "WOAK", "EMBR", "MONT", "POWL", "CIVC", "16TH", "24TH", "GLEN", "BALB",
               "DALY", "COLM", "SSAN", "SBRN", "SFIA", "MLBR"],
    "orange": ["RICH", "DELN", "PLZA", "NBRK", "DBRK", "ASHB", "MCAR", "19TH", "12TH", "LAKE", "FTVL",
               "COLS", "SANL", "BAYF", "HAYW", "SHAY", "UCTY", "FRMT", "WARM", "MLPT", "BERY"],
    "red": ["RICH", "DELN", "PLZA", "NBRK", "DBRK", "ASHB", "MCAR", "19TH", "12TH", "WOAK", "EMBR",
            "MONT", "POWL", "CIVC", "16TH", "24TH", "GLEN", "BALB", "DALY", "COLM", "SSAN", "SBRN",
            "SFIA", "MLBR"],
    "green": ["BERY", "MLPT", "WARM", "FRMT", "UCTY", "SHAY", "HAYW", "BAYF", "SANL", "COLS", "FTVL",
              "LAKE", "WOAK", "EMBR", "MONT", "POWL", "CIVC", "16TH", "24TH", "GLEN", "BALB", "DALY"],
    "blue": ["DUBL", "WDUB", "CAST", "BAYF", "SANL", "COLS", "FTVL", "LAKE", "WOAK", "EMBR", "MONT",
             "POWL", "CIVC", "16TH", "24TH", "GLEN", "BALB", "DALY"],
    "oak": ["COLS", "OAKL"],
}
# Track also runs San Bruno -> Millbrae directly.
EXTRA_EDGES = [("SBRN", "MLBR")]

WEST = {"EMBR", "MONT", "POWL", "CIVC", "16TH", "24TH", "GLEN", "BALB", "DALY",
        "COLM", "SSAN", "SBRN", "SFIA", "MLBR"}
SAN_MATEO = {"COLM", "SSAN", "SBRN", "SFIA", "MLBR"}
CATEGORIES = {"5": "youth", "2": "senior", "16": "start"}  # GTFS rider_category_id -> key


def haversine_mi(a, b):
    r = 3958.8
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def load_feed(refresh):
    if refresh or not os.path.exists(FEED_PATH):
        os.makedirs(os.path.dirname(FEED_PATH), exist_ok=True)
        print("Downloading", FEED_URL)
        with urllib.request.urlopen(FEED_URL, timeout=120) as r, open(FEED_PATH, "wb") as f:
            f.write(r.read())
    z = zipfile.ZipFile(FEED_PATH)
    return lambda name: list(csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig")))


def main():
    read = load_feed("--refresh" in sys.argv)
    feed_info = read("feed_info.txt")[0]

    stations = {}
    for s in read("stops.txt"):
        if s["location_type"] == "1" or (not s["parent_station"] and s["location_type"] in ("", "0")):
            stations[s["stop_id"]] = {"name": s["stop_name"], "lat": float(s["stop_lat"]), "lon": float(s["stop_lon"])}
    abbrs = sorted({a for seq in LINES.values() for a in seq})
    missing = [a for a in abbrs if a not in stations]
    if missing:
        sys.exit(f"Stations missing from stops.txt: {missing}")

    # Shapes -> cumulative distance along each polyline.
    pts = defaultdict(list)
    for p in read("shapes.txt"):
        pts[p["shape_id"]].append((int(p["shape_pt_sequence"]), float(p["shape_pt_lat"]), float(p["shape_pt_lon"])))
    shapes = {}
    for k, v in pts.items():
        v.sort()
        line = [(a, b) for _, a, b in v]
        cum = [0.0]
        for i in range(1, len(line)):
            cum.append(cum[-1] + haversine_mi(line[i - 1], line[i]))
        shapes[k] = (line, cum)

    def nearest(shape, abbr):
        line, _ = shape
        loc = (stations[abbr]["lat"], stations[abbr]["lon"])
        i = min(range(len(line)), key=lambda j: haversine_mi(line[j], loc))
        return i, haversine_mi(line[i], loc)

    edges = {}
    pairs = [(a, b) for seq in LINES.values() for a, b in zip(seq, seq[1:])] + EXTRA_EDGES
    for a, b in pairs:
        key = tuple(sorted((a, b)))
        if key in edges:
            continue
        best = None
        for shape in shapes.values():
            ia, da = nearest(shape, a)
            ib, db = nearest(shape, b)
            if da < 0.15 and db < 0.15 and ia != ib:
                length = abs(shape[1][ib] - shape[1][ia])
                best = length if best is None else min(best, length)
        if best is None:  # fall back to straight line with a small curvature allowance
            best = 1.1 * haversine_mi((stations[a]["lat"], stations[a]["lon"]), (stations[b]["lat"], stations[b]["lon"]))
        edges[key] = best

    adj = defaultdict(dict)
    for (a, b), w in edges.items():
        adj[a][b] = adj[b][a] = w

    def shortest(src):
        dist, q = {src: 0.0}, [(0.0, src)]
        while q:
            d, u = heapq.heappop(q)
            if d > dist[u]:
                continue
            for v, w in adj[u].items():
                if d + w < dist.get(v, 1e9):
                    dist[v] = d + w
                    heapq.heappush(q, (d + w, v))
        return dist

    miles = {a: shortest(a) for a in abbrs}

    # Fares in cents.
    price = {r["fare_id"]: round(float(r["price"]) * 100) for r in read("fare_attributes.txt")}
    cat_price = defaultdict(dict)
    for r in read("fare_rider_categories.txt"):
        if r["rider_category_id"] in CATEGORIES:
            cat_price[r["fare_id"]][CATEGORIES[r["rider_category_id"]]] = round(float(r["price"]) * 100)
    fare = {}
    for r in read("fare_rules.txt"):
        o, d, fid = r["origin_id"], r["destination_id"], r["fare_id"]
        if o in abbrs and d in abbrs:
            fare[(o, d)] = {"adult": price[fid], **cat_price[fid]}
    gaps = [(o, d) for o in abbrs for d in abbrs if (o, d) not in fare]
    if gaps:
        sys.exit(f"Fare table is missing {len(gaps)} pairs, e.g. {gaps[:5]}")

    A = lambda o, d: fare[(o, d)]["adult"]
    base = A("EMBR", "MONT")  # minimum fare (short trip, no surcharges)
    params = {
        "minimum": base,
        "transbay": A("WOAK", "EMBR") - base,
        "dalyCity": A("BALB", "DALY") - base,
        "sanMateo": A("COLM", "SSAN") - base,
        "sfo": round(statistics.median(
            A(x, "SFIA") - (A(x, "SBRN") + A(x, "MLBR")) / 2 for x in abbrs if x not in SAN_MATEO and x != "OAKL") / 5) * 5,
        "excursion": A("12TH", "12TH"),
    }

    keys = ["adult", "youth", "senior", "start"]
    matrix = {k: [[fare[(o, d)][k] for d in abbrs] for o in abbrs] for k in keys}
    out = {
        "feed": {"version": feed_info.get("feed_version"), "start": feed_info.get("feed_start_date"),
                 "end": feed_info.get("feed_end_date"), "url": FEED_URL},
        "stations": [{"id": a, "name": stations[a]["name"]} for a in abbrs],
        "lines": LINES,
        "edges": [[a, b, round(w, 2)] for (a, b), w in sorted(edges.items())],
        "miles": [[round(miles[o][d], 2) for d in abbrs] for o in abbrs],
        "fares": matrix,
        "params": params,
        "west": sorted(WEST),
        "sanMateo": sorted(SAN_MATEO),
    }
    with open(OUT_PATH, "w") as f:
        f.write("// Generated by tools/build_data.py from BART's official GTFS feed. Do not edit by hand.\n")
        f.write("window.BART_DATA = ")
        json.dump(out, f, separators=(",", ":"))
        f.write(";\n")
    print(f"Wrote {OUT_PATH}: {len(abbrs)} stations, {len(fare)} fare pairs, feed v{out['feed']['version']}")
    print("Estimated components (cents):", params)


if __name__ == "__main__":
    main()
