#!/usr/bin/env python3
"""Build transit.js: timetables, stations, transfers and fares for every system the planner uses.

Usage:
    python3 tools/build_transit.py [--refresh]

Downloads each operator's official GTFS feed into data/feeds/ (git-ignored) unless it is
already cached. Standard library only.
"""
import csv, io, json, math, os, re, sys, urllib.request, zipfile
from collections import defaultdict
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FEED_DIR = os.path.join(ROOT, "data", "feeds")
OUT = os.path.join(ROOT, "transit.js")

# key: (display name, feed URL, mode, color, route filter)
FEEDS = {
    "BART": ("BART", "https://www.bart.gov/dev/schedules/google_transit.zip", "metro", "#0099d8",
             lambda r: r["route_type"] == "1"),
    "CT": ("Caltrain", "https://data.trilliumtransit.com/gtfs/caltrain-ca-us/caltrain-ca-us.zip", "rail", "#c4122f",
           lambda r: r["route_type"] == "2"),
    "SMART": ("SMART", "https://data.trilliumtransit.com/gtfs/smart-ca-us/smart-ca-us.zip", "rail", "#11753e",
              lambda r: r["route_type"] == "2"),
    "VTA": ("VTA Light Rail", "https://gtfs.vta.org/gtfs_vta.zip", "lightrail", "#0072ce",
            lambda r: r["route_type"] == "0" and not r["route_short_name"].lower().startswith("event")),
    "SFBF": ("SF Bay Ferry", "https://data.trilliumtransit.com/gtfs/sfbayferry-ca-us/sfbayferry-ca-us.zip", "ferry", "#004a8f",
             lambda r: r["route_type"] == "4"),
    "GGF": ("Golden Gate Ferry", "https://realtime.goldengate.org/gtfsstatic/GTFSTransitData.zip", "ferry", "#c1272d",
            lambda r: r["route_type"] == "4"),
    "AMTK": ("Capitol Corridor", "https://content.amtrak.com/content/gtfs/GTFS.zip", "intercity", "#1b4f8f",
             lambda r: r["route_type"] == "2" and "Capitol Corridor" in r["route_long_name"]),
    "MUNI": ("Muni Metro", "https://muni-gtfs.apps.sfmta.com/data/muni_gtfs-current.zip", "lightrail", "#bf2b45",
             lambda r: r["route_type"] == "0" and r["route_short_name"].strip() in ("J", "K", "L", "M", "N", "T")),
    "ACE": ("ACE", "https://files.mobilitydatabase.org/mdb-2684/latest.zip", "rail", "#77297d",
            lambda r: r["route_type"] == "2"),
}
FILE = {"MUNI": "muni", "ACE": "ace", "BART": "bart", "CT": "caltrain", "SMART": "smart", "VTA": "vta", "SFBF": "sfbayferry", "GGF": "ggt", "AMTK": "amtrak"}

# Walking links that are longer than the automatic radius but commonly used.
EXTRA_WALKS = [("BART:12TH", "SFBF:oakland-ferry-terminal", 16), ("BART:12TH", "AMTK:oakland", 15),
               ("SFBF:oakland-ferry-terminal", "AMTK:oakland", 6)]
WALK_RADIUS_M = 650

# Golden Gate Ferry fares (cents) from goldengate.org's 2026 ferry fare card (Clipper / contactless):
# adult, youth, senior/disabled, Clipper START. Angel Island trips use the Angel Island fare.
GGF_FARES = {"Larkspur": [950, 700, 700, 475], "Sausalito": [850, 700, 700, 425],
             "Tiburon": [850, 700, 700, 425], "Angel Island": [1000, 800, 800, 575]}


def slug(s):
    s = re.sub(r"\b(station|caltrain|amtrak|smart)\b", "", s.lower())
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def tidy(name, ag):
    n = name
    if ag == "MUNI":  # Muni lists each direction of a subway stop separately ("Metro Powell Station/Outbound")
        n = re.sub(r"^Metro\s+", "", n)
        n = re.sub(r"\s*(Station)?\s*/?\s*(Outbound|Inbound|Downtown|Outbd|Downtn|Northbound|Southbound|Eastbound|Westbound)$", "", n, flags=re.I)
        n = re.sub(r"\s+Station$", "", n)
    n = re.sub(r"\s+(Caltrain\s+)?Station$", "", n).replace(" Amtrak", "").replace("SMART ", "")
    return n.strip()


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def open_feed(key, refresh):
    os.makedirs(FEED_DIR, exist_ok=True)
    path = os.path.join(FEED_DIR, FILE[key] + ".zip")
    if refresh or not os.path.exists(path):
        print("Downloading", FEEDS[key][1])
        with urllib.request.urlopen(FEEDS[key][1], timeout=180) as r, open(path, "wb") as f:
            f.write(r.read())
    z = zipfile.ZipFile(path)
    names = {n.split("/")[-1]: n for n in z.namelist() if not n.startswith("__MACOSX")}

    def read(name):
        if name not in names:
            return []
        return list(csv.DictReader(io.TextIOWrapper(z.open(names[name]), encoding="utf-8-sig")))
    return read


def to_min(t, shift=0):
    h, m, s = (int(x) for x in t.strip().split(":"))
    return h * 60 + m + (1 if s >= 30 else 0) + shift


def main():
    refresh = "--refresh" in sys.argv
    stations, station_idx = [], {}
    routes, patterns, services, svc_idx = [], {}, [], {}
    feeds_meta, fares = {}, {}
    today = date.today().strftime("%Y%m%d")

    for key, (label, url, mode, color, keep) in FEEDS.items():
        read = open_feed(key, refresh)
        stops = {s["stop_id"]: s for s in read("stops.txt")}

        # Station id for every stop: parent station, else the stop (merging same-name stops nearby).
        by_name = {}
        sid_of = {}
        for s in stops.values():
            if s.get("location_type") not in ("", "0", None) or "NOT A PUBLIC STOP" in s["stop_name"]:
                continue
            par = stops.get(s.get("parent_station") or "")
            base = par or s
            if key == "BART":
                sid = "BART:" + base["stop_id"]
            else:
                sid = f"{key}:{slug(tidy(base['stop_name'], key))}"
            sid_of[s["stop_id"]] = sid
            if sid not in station_idx:
                station_idx[sid] = len(stations)
                stations.append([sid, tidy(base["stop_name"], key), round(float(base["stop_lat"]), 5),
                                 round(float(base["stop_lon"]), 5), key, s.get("zone_id") or ""])

        rts = {r["route_id"]: r for r in read("routes.txt") if keep(r)}
        route_ix = {}
        for rid, r in rts.items():
            c = (r.get("route_color") or "").strip()
            route_ix[rid] = len(routes)
            routes.append([key, r.get("route_short_name") or "", r.get("route_long_name") or "",
                           "#" + c if c and c.upper() not in ("FFFFFF", "000000") else color])

        trips = {t["trip_id"]: t for t in read("trips.txt") if t["route_id"] in rts}

        # Services (calendar + exceptions), kept only if they are used and not already over.
        cal = {}
        for c in read("calendar.txt"):
            mask = sum(1 << i for i, d in enumerate(("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")) if c[d] == "1")
            cal[c["service_id"]] = [c["start_date"], c["end_date"], mask, [], []]
        for c in read("calendar_dates.txt"):
            e = cal.setdefault(c["service_id"], ["99999999", "00000000", 0, [], []])
            (e[3] if c["exception_type"] == "1" else e[4]).append(c["date"])
        used = {t["service_id"] for t in trips.values()}
        lo, hi = "99999999", "00000000"
        for s in used:
            if s not in cal:
                continue
            e = cal[s]
            dates = e[3] + ([e[0], e[1]] if e[2] else [])
            if not dates or max(dates) < today:
                continue
            e[3] = [d for d in e[3] if d >= today]
            e[4] = [d for d in e[4] if d >= today]
            svc_idx[(key, s)] = len(services)
            services.append(e)
            lo, hi = min(lo, min(dates)), max(hi, max(dates))
        feeds_meta[key] = {"name": label, "url": url, "mode": mode, "color": color, "from": lo, "to": hi}

        # Amtrak's feed is in Eastern time; everything else is Pacific.
        tz = (read("agency.txt") or [{}])[0].get("agency_timezone", "")
        shift = -180 if tz == "America/New_York" else 0
        # Stop times grouped by trip.
        st = defaultdict(list)
        for r in read("stop_times.txt"):
            if r["trip_id"] in trips and r.get("departure_time"):
                st[r["trip_id"]].append((int(r["stop_sequence"]), r["stop_id"], r["arrival_time"] or r["departure_time"], r["departure_time"]))
        for tid, rows in st.items():
            t = trips[tid]
            si = svc_idx.get((key, t["service_id"]))
            if si is None:
                continue
            rows.sort()
            seq, arr, dep = [], [], []
            for _, stop, a, d in rows:
                s = station_idx.get(sid_of.get(stop))
                if s is None:
                    continue
                if seq and seq[-1] == s:  # same station twice (platform change)
                    dep[-1] = to_min(d, shift)
                    continue
                seq.append(s); arr.append(to_min(a, shift)); dep.append(to_min(d, shift))
            if len(seq) < 2:
                continue
            pk = (route_ix[t["route_id"]], tuple(seq))
            p = patterns.setdefault(pk, {"offs": {}, "trips": []})
            start = dep[0]
            off = tuple(x - start for pair in zip(arr, dep) for x in pair)
            oi = p["offs"].setdefault(off, len(p["offs"]))
            p["trips"].append([si, start, oi, (t.get("trip_headsign") or "").strip()])

        # Fares
        if key == "CT" or key == "SMART":
            attr = {a["fare_id"]: round(float(a["price"]) * 100) for a in read("fare_attributes.txt")}
            cats = defaultdict(dict)
            for r in read("fare_rider_categories.txt"):
                cats[r["fare_id"]][r["rider_category_id"]] = round(float(r["price"]) * 100)
            zf = {}
            for r in read("fare_rules.txt"):
                if r["origin_id"] and r["destination_id"]:
                    c = cats.get(r["fare_id"], {})
                    zf[r["origin_id"] + "|" + r["destination_id"]] = [attr[r["fare_id"]], c.get("5"), c.get("2"), c.get("6")]
            fares[key] = {"zones": zf}
        elif key == "MUNI":
            flat = [round(float(a["price"]) * 100) for a in read("fare_attributes.txt") if a.get("transfer_duration")]
            fares[key] = {"flat": min(flat) if flat else 300}
        elif key == "VTA":
            flat = [round(float(a["price"]) * 100) for a in read("fare_attributes.txt") if a["payment_method"] == "1"]
            fares[key] = {"flat": min(flat) if flat else 250}
        elif key == "SFBF":
            attr = {a["fare_id"]: round(float(a["price"]) * 100) for a in read("fare_attributes.txt")}
            byroute, byzone = {}, {}
            for r in read("fare_rules.txt"):
                if r["route_id"]:
                    byroute[routes[route_ix[r["route_id"]]][1]] = attr[r["fare_id"]]
                elif r["origin_id"]:
                    byzone[r["origin_id"]] = attr[r["fare_id"]]
            fares[key] = {"routes": byroute, "zones": byzone}
        elif key == "GGF":
            fares[key] = {"table": GGF_FARES}
    # Stations with no service in the kept trips are dropped (bus-only stops etc.).
    served = sorted({s for k in patterns for s in k[1]})
    remap = {old: new for new, old in enumerate(served)}
    stations = [stations[i] for i in served]
    pats = []
    for (ri, seq), p in patterns.items():
        offs = [list(o) for o, _ in sorted(p["offs"].items(), key=lambda kv: kv[1])]
        trips = sorted(p["trips"], key=lambda t: t[1])
        heads = sorted({t[3] for t in trips})
        pats.append({"r": ri, "s": [remap[s] for s in seq], "o": offs,
                     "t": [[t[0], t[1], t[2], heads.index(t[3])] for t in trips], "h": heads})

    # Walking transfers between stations of different systems (and same-system stations nearby).
    ix = {s[0]: i for i, s in enumerate(stations)}
    walks = {}
    for i, a in enumerate(stations):
        for j in range(i + 1, len(stations)):
            b = stations[j]
            if a[4] == b[4] and a[4] in ("BART",):
                continue
            d = hav(a[2:4], b[2:4])
            if d <= WALK_RADIUS_M:
                walks[(i, j)] = max(3, round(d * 1.3 / 75) + 2)  # 75 m/min, plus a 2 minute buffer
    for a, b, m in EXTRA_WALKS:
        if a in ix and b in ix:
            walks[tuple(sorted((ix[a], ix[b])))] = m
        else:
            print("  (walk link skipped, station missing:", a if a not in ix else b, ")")

    out = {"feeds": feeds_meta,
           "stations": [s[:5] + ([s[5]] if s[5] else []) for s in stations],
           "routes": routes, "services": services, "patterns": pats,
           "walks": [[a, b, m] for (a, b), m in sorted(walks.items())], "fares": fares}
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// Generated by tools/build_transit.py from each operator's official GTFS feed. Do not edit by hand.\n")
        f.write("window.TRANSIT = ")
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
        f.write(";\n")
    cross = [(stations[a][0], stations[b][0], m) for (a, b), m in walks.items() if stations[a][4] != stations[b][4]]
    print(f"Wrote {OUT}: {len(stations)} stations, {len(pats)} patterns, "
          f"{sum(len(p['t']) for p in pats)} trips, {os.path.getsize(OUT) // 1024} KB")
    for k, v in feeds_meta.items():
        print(f"  {k:5} {v['from']}–{v['to']}")
    print("  transfers between systems:", ", ".join(f"{a}↔{b} {m}m" for a, b, m in sorted(cross)))


if __name__ == "__main__":
    main()
