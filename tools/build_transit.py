#!/usr/bin/env python3
"""Build transit.js: timetables, stations, transfers and fares for every system the planner uses.

Usage:
    python3 tools/build_transit.py [--refresh]

Downloads each operator's official GTFS feed into data/feeds/ (git-ignored) unless it is
already cached. Standard library only.
"""
import csv, io, json, math, os, re, sys, urllib.request, zipfile
from collections import Counter, defaultdict
from datetime import date, timedelta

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

# Local buses. They aren't drawn on the map, but the planner can ride them between rail and ferry stations.
# key: (operator, feed URL, file in data/feeds, colour, fare group). The Mobility Database mirrors the
# feeds that 511 serves only with an API key. A fare group lets a bus share one fare with that operator's trains.
MDB = "https://files.mobilitydatabase.org/{}/latest.zip"
BUS_FEEDS = {
    "AC": ("AC Transit", MDB.format("mdb-2455"), "actransit", "#00843d", None),
    "SF": ("Muni", FEEDS["MUNI"][1], "muni", "#bf2b45", "MUNI"),
    "SC": ("VTA", FEEDS["VTA"][1], "vta", "#0072ce", "VTA"),
    "SM": ("SamTrans", MDB.format("mdb-2708"), "samtrans", "#d61f26", None),
    "GG": ("Golden Gate Transit", FEEDS["GGF"][1], "ggt", "#b8282e", None),
    "CC": ("County Connection", MDB.format("mdb-2421"), "countyconnection", "#0067b1", None),
    "TD": ("Tri Delta Transit", MDB.format("ntd-90162"), "tridelta", "#1d5fa8", None),
    "WC": ("WestCAT", MDB.format("mdb-78"), "westcat", "#a6192e", None),
    "WH": ("Wheels (LAVTA)", MDB.format("mdb-64"), "lavta", "#5b9b2c", None),
    "UC": ("Union City Transit", MDB.format("mdb-628"), "unioncity", "#00629b", None),
    "EM": ("Emery Go-Round", MDB.format("mdb-2224"), "emerygoround", "#7ab929", None),
    "MA": ("Marin Transit", MDB.format("mdb-2937"), "marintransit", "#0083ca", None),
    "ST": ("SolTrans", MDB.format("mdb-80"), "soltrans", "#592e91", None),
    "SX": ("SolanoExpress", MDB.format("mdb-3633"), "solanoexpress", "#d9ab28", None),
    "FS": ("FAST", MDB.format("mdb-76"), "fast", "#00539b", None),
    "VN": ("Napa VINE", MDB.format("mdb-1288"), "vine", "#7b2a6b", None),
    "PE": ("Petaluma Transit", MDB.format("mdb-2947"), "petaluma", "#0072bc", None),
    "SR": ("Santa Rosa CityBus", MDB.format("mdb-2948"), "santarosa", "#005596", None),
    "SO": ("Sonoma County Transit", MDB.format("mdb-70"), "sonomacounty", "#00703c", None),
}
# Marin Transit's feed lists its fares without saying which routes they're for; $2 is its local adult fare.
BUS_FARE = {"MA": 200}
BUS_STOP_RADIUS_M = 350  # a bus stop this close to a station serves it
BUS_STALE_DAYS = 365  # feeds whose timetable ended longer ago than this are left out
BUS_DAYS = {"wk": 2, "sa": 5, "su": 6}  # a Wednesday, Saturday and Sunday stand for each kind of day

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
    return open_zip(FILE[key], FEEDS[key][1], refresh)


def open_zip(file, url, refresh):
    os.makedirs(FEED_DIR, exist_ok=True)
    path = os.path.join(FEED_DIR, file + ".zip")
    if refresh or not os.path.exists(path):
        print("Downloading", url)
        with urllib.request.urlopen(url, timeout=180) as r, open(path, "wb") as f:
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

    bus = build_bus(stations, pats, walks, refresh)
    out = {"feeds": feeds_meta,
           "stations": [s[:5] + ([s[5]] if s[5] else []) for s in stations],
           "routes": routes, "services": services, "patterns": pats,
           "walks": [[a, b, m] for (a, b), m in sorted(walks.items())], "fares": fares, "bus": bus}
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
    print(f"  buses: {len(bus['pats'])} patterns, {len(json.dumps(bus, separators=(',', ':'))) // 1024} KB")
    for k, v in bus["ops"].items():
        print(f"  {k:5} {v['from']}–{v['to']}{'  (out of date)' if v.get('stale') else ''}")
    print("  transfers between systems:", ", ".join(f"{a}↔{b} {m}m" for a, b, m in sorted(cross)))


def services_on(cal, d):
    """Service ids running on date d (YYYYMMDD), from calendar entries [start, end, weekday mask, added, removed]."""
    dow = date(int(d[:4]), int(d[4:6]), int(d[6:])).weekday()
    return {s for s, (a, b, mask, add, rem) in cal.items() if d in add or (d not in rem and a <= d <= b and mask >> dow & 1)}


def headways(deps):
    """Departures (minutes) summed up as runs of [first, last, minutes apart] (0 apart: a lone departure)."""
    runs = []
    for d in sorted(set(deps)):
        if runs:
            r = runs[-1]
            gap, every = d - r[1], (r[1] - r[0]) / (r[3] - 1) if r[3] > 1 else None
            if gap <= 90 and (every is None or abs(gap - every) <= max(4, every / 4)):
                r[1], r[3] = d, r[3] + 1
                continue
        runs.append([d, d, 0, 1])
    return [x for r in runs for x in (r[0], r[1], round((r[1] - r[0]) / (r[3] - 1)) if r[3] > 1 else 0)]


def build_bus(stations, pats, walks, refresh):
    """Bus rides between rail and ferry stations: each route's stops near stations, typical travel times,
    and how often it runs through the day, rather than full timetables."""
    today = date.today()
    grid = defaultdict(list)
    for i, s in enumerate(stations):
        grid[(round(s[2] * 100), round(s[3] * 100))].append(i)

    def near(lat, lon):
        best = None
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for i in grid.get((round(lat * 100) + dy, round(lon * 100) + dx), ()):
                    d = hav((lat, lon), stations[i][2:4])
                    if d <= BUS_STOP_RADIUS_M and (best is None or d < best[1]):
                        best = (i, d)
        return best

    # Station pairs a train or ferry already links directly, or that are a short walk apart: no bus needed.
    skip = set()
    for p in pats:
        for a in range(len(p["s"])):
            for b in range(a + 1, len(p["s"])):
                skip.add((p["s"][a], p["s"][b]))
    for a, b in walks:
        skip.add((a, b)); skip.add((b, a))
    ok = lambda a, b: a != b and (a, b) not in skip

    ops, routes, groups, names, name_ix, out = {}, [], {}, [], {}, []
    for key, (label, url, file, color, group) in BUS_FEEDS.items():
        read = open_zip(file, url, refresh)
        cal = {}
        for c in read("calendar.txt"):
            mask = sum(1 << i for i, d in enumerate(("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")) if c[d] == "1")
            cal[c["service_id"]] = [c["start_date"], c["end_date"], mask, set(), set()]
        for c in read("calendar_dates.txt"):
            e = cal.setdefault(c["service_id"], ["99999999", "00000000", 0, set(), set()])
            (e[3] if c["exception_type"] == "1" else e[4]).add(c["date"])
        span = [d for e in cal.values() for d in ([e[0], e[1]] if e[2] else []) + sorted(e[3])]
        lo, hi = min(span), max(span)
        end = date(int(hi[:4]), int(hi[4:6]), int(hi[6:]))
        if (today - end).days > BUS_STALE_DAYS:
            print(f"  (bus feed skipped, its timetable ended {hi}: {label})")
            continue
        # A date of each kind to read the timetable from: the coming week, or the feed's last week if it has ended.
        days = {}
        for dt, wd in BUS_DAYS.items():
            d = today + timedelta(days=(wd - today.weekday()) % 7)
            while d > end:
                d -= timedelta(days=7)
            while d.strftime("%Y%m%d") < lo:
                d += timedelta(days=7)
            days[dt] = services_on(cal, d.strftime("%Y%m%d"))

        stops = {s["stop_id"]: s for s in read("stops.txt")}
        at = {}
        for sid, s in stops.items():
            if s.get("location_type") not in ("", "0", None) or not s.get("stop_lat"):
                continue
            n = near(float(s["stop_lat"]), float(s["stop_lon"]))
            if n:
                at[sid] = (n[0], max(1, round(n[1] * 1.3 / 75)))
        rts = {r["route_id"]: r for r in read("routes.txt") if r["route_type"].strip() in ("3", "11")}  # buses and trolleybuses
        trips = {t["trip_id"]: t for t in read("trips.txt") if t["route_id"] in rts}
        st = defaultdict(list)
        for r in read("stop_times.txt"):
            if r["trip_id"] in trips and r["stop_id"] in at and (r.get("arrival_time") or r.get("departure_time")):
                st[r["trip_id"]].append((int(r["stop_sequence"]), r["stop_id"], r["arrival_time"] or r["departure_time"]))

        attr = {}
        for a in read("fare_attributes.txt"):
            try:
                attr[a["fare_id"]] = round(float(a["price"]) * 100)
            except (KeyError, ValueError):
                pass
        rules = [r for r in read("fare_rules.txt") if r.get("fare_id") in attr and not r.get("contains_id")]

        def fare(route_id, oz, dz):
            if key in BUS_FARE:
                return BUS_FARE[key]
            if not rules:
                return next(iter(set(attr.values()))) if len(set(attr.values())) == 1 else None
            c = [attr[r["fare_id"]] for r in rules if r.get("route_id", "") in ("", route_id)
                 and r.get("origin_id", "") in ("", oz) and r.get("destination_id", "") in ("", dz)]
            return min(c) if c else None

        route_ix = {}
        for tid, rows in st.items():
            t = trips[tid]
            rows.sort()
            seq = []  # (station, minutes, stop id), one per station passed
            for _, stop, tm in rows:
                s = at[stop][0]
                if seq and seq[-1][0] == s:  # several stops near one station: the closest one
                    if at[stop][1] < at[seq[-1][2]][1]:
                        seq[-1] = (s, to_min(tm), stop)
                    continue
                seq.append((s, to_min(tm), stop))
            keep = [i for i in range(len(seq)) if any(ok(seq[i][0], seq[j][0]) if j > i else ok(seq[j][0], seq[i][0]) for j in range(len(seq)) if j != i)]
            if len(keep) < 2:
                continue
            seq = [seq[i] for i in keep]
            if t["route_id"] not in route_ix:
                r = rts[t["route_id"]]
                route_ix[t["route_id"]] = len(routes)
                routes.append([key, (r.get("route_short_name") or "").strip(), (r.get("route_long_name") or "").strip()])
            gk = (route_ix[t["route_id"]], tuple(x[0] for x in seq))
            g = groups.setdefault(gk, {"route": t["route_id"], "stops": [Counter() for _ in seq], "trips": []})
            g["trips"].append((t["service_id"], seq[0][1], [x[1] - seq[0][1] for x in seq]))
            for c, x in zip(g["stops"], seq):
                c[x[2]] += 1
        ops[key] = {"name": label, "url": url, "color": color, "from": lo, "to": hi, **({"group": group} if group else {}),
                    **({"stale": True} if end < today else {})}

        for (ri, seq), g in groups.items():
            d = [headways([t[1] for t in g["trips"] if t[0] in days[dt]]) for dt in BUS_DAYS]
            if not any(d):
                continue
            n, trips_ = len(seq), g["trips"]
            g["stops"] = [c.most_common(1)[0][0] for c in g["stops"]]
            offs = [sorted(t[2][i] for t in trips_)[len(trips_) // 2] for i in range(n)]
            for i in range(1, n):
                offs[i] = max(offs[i], offs[i - 1])
            zone = lambda sid: stops[sid].get("zone_id") or ""
            fares = [fare(g["route"], zone(g["stops"][i]), zone(g["stops"][j])) for i in range(n) for j in range(i + 1, n)]
            nm = []
            for sid in g["stops"]:
                name = stops[sid]["stop_name"].strip()
                if name not in name_ix:
                    name_ix[name] = len(names)
                    names.append(name)
                nm.append(name_ix[name])
            p = {"r": ri, "s": list(seq), "o": offs, "w": [at[sid][1] for sid in g["stops"]], "n": nm, "d": d,
                 "f": fares[0] if len(set(fares)) == 1 else fares}
            x = [v for i in range(n) for j in range(i + 1, n) if not ok(seq[i], seq[j]) for v in (i, j)]
            if x:
                p["x"] = x
            out.append(p)
        groups.clear()
    used = {routes[p["r"]][0] for p in out}
    for k in [k for k in ops if k not in used]:
        print(f"  (no bus links between stations: {ops.pop(k)['name']})")
    return {"ops": ops, "routes": routes, "names": names, "pats": out}


if __name__ == "__main__":
    main()
