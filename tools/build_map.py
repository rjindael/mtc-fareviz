#!/usr/bin/env python3
"""Build map.js (the system map drawing) from BART's official system map PDF.

Usage:
    python3 tools/build_map.py [--refresh]

Needs poppler-utils (pdftocairo, pdftotext). Downloads the PDF into data/ if it is
missing. Writes ./map.js, which index.html loads.

The script copies the vector geometry of the land, the lines, tick marks, transfer
symbols, terminal badges and icons, plus the position and size of every station
label. The app then draws all of it as SVG. Station anchor points are listed in
ANCHORS below. They match the 2026-10 edition of the map, so check them if BART
redraws the map.
"""
import html, json, math, os, re, subprocess, sys, tempfile, urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF_URL = "https://www.bart.gov/sites/default/files/2026-10/BART-Detailed-Map-Web.pdf"
PDF_PATH = os.path.join(ROOT, "data", "BART-Detailed-Map-Web.pdf")
OUT_PATH = os.path.join(ROOT, "map.js")
VIEWBOX = [250, 120, 3120, 2420]  # x, y, w, h in PDF points: the BART network without the San José extension

# Station anchor points (PDF points): tick midpoints, transfer symbol centers or terminal badges.
ANCHORS = {
    "RICH": (979, 368), "DELN": (1043.5, 452.5), "PLZA": (1118.5, 526.5), "NBRK": (1192.5, 600.5),
    "DBRK": (1266.5, 675.5), "ASHB": (1341.5, 749.5),
    "ANTC": (2680.5, 303.5), "PCTR": (2503, 290), "PITT": (2285.5, 303.5), "NCON": (2069, 290),
    "CONC": (1927, 382.5), "PHIL": (1852.5, 457), "WCRK": (1777.5, 531.5), "LAFY": (1703.5, 605.5),
    "ORIN": (1629, 680), "ROCK": (1554.5, 754.5),
    "MCAR": (1445.5, 907.5), "19TH": (1444.5, 982.5), "12TH": (1459.5, 1057), "WOAK": (1331, 1176),
    "EMBR": (1027.5, 1234.5), "MONT": (974.5, 1286.5), "POWL": (921.5, 1339.5), "CIVC": (868.5, 1392),
    "16TH": (814, 1531), "24TH": (814, 1606), "GLEN": (814, 1680), "BALB": (830, 1754.5),
    "DALY": (850.5, 1914), "COLM": (924.5, 1988), "SSAN": (998.5, 2062.5), "SBRN": (1073.5, 2137),
    "SFIA": (1161, 2225), "MLBR": (1258, 2303),
    "LAKE": (1535, 1264), "FTVL": (1615, 1344), "COLS": (1674, 1444.5), "SANL": (1775, 1504),
    "BAYF": (1845, 1593.5), "CAST": (2187, 1622.5), "WDUB": (2494, 1622.5), "DUBL": (2704, 1636.5),
    "HAYW": (1999.5, 1751), "SHAY": (2092.5, 1844.5), "UCTY": (2185.5, 1937.5), "FRMT": (2277.5, 2030),
    "WARM": (2421, 2178.5), "MLPT": (2425.5, 2273), "BERY": (2412, 2381.5), "OAKL": (1634.5, 1631.5),
}
# Label text for each station, as it appears on the map (one entry per line of text).
LABELS = {
    "RICH": ["Richmond"], "DELN": ["El Cerrito del Norte"], "PLZA": ["El Cerrito Plaza"], "NBRK": ["North Berkeley"],
    "DBRK": ["Downtown Berkeley"], "ASHB": ["Ashby"], "ANTC": ["Antioch"], "PCTR": ["Pittsburg", "Center"],
    "PITT": ["Pittsburg/", "Bay Point"], "NCON": ["North Concord/", "Martinez"], "CONC": ["Concord"],
    "PHIL": ["Pleasant Hill/Contra Costa Centre"], "WCRK": ["Walnut Creek"], "LAFY": ["Lafayette"], "ORIN": ["Orinda"],
    "ROCK": ["Rockridge"], "MCAR": ["MacArthur"], "19TH": ["19th St/Oakland"], "12TH": ["12th St/Oakland City Center"],
    "WOAK": ["West", "Oakland"], "EMBR": ["Embarcadero"], "MONT": ["Montgomery St"], "POWL": ["Powell St"],
    "CIVC": ["Civic Center/UN Plaza"], "16TH": ["16th St Mission"], "24TH": ["24th St Mission"], "GLEN": ["Glen Park"],
    "BALB": ["Balboa Park"], "DALY": ["Daly City"], "COLM": ["Colma"], "SSAN": ["South San Francisco"],
    "SBRN": ["San Bruno"], "SFIA": ["San Francisco", "International Airport (SFO)"], "MLBR": ["Millbrae"],
    "LAKE": ["Lake Merritt"], "FTVL": ["Fruitvale"], "COLS": ["Coliseum"], "SANL": ["San Leandro"], "BAYF": ["Bay Fair"],
    "CAST": ["Castro", "Valley"], "WDUB": ["West Dublin/", "Pleasanton"], "DUBL": ["Dublin/Pleasanton"],
    "HAYW": ["Hayward"], "SHAY": ["South Hayward"], "UCTY": ["Union City"], "FRMT": ["Fremont"],
    "WARM": ["Warm Springs/South Fremont"], "MLPT": ["Milpitas"], "BERY": ["Berryessa/North San José"],
    "OAKL": ["Oakland", "International", "Airport (OAK)"],
}
NOTES = ["TIMED TRANSFER (SOUTHBOUND)", "TIMED TRANSFER (NORTHBOUND)"]
REGIONS = ["SAN FRANCISCO", "OAKLAND", "EAST BAY", "PENINSULA"]
CALLOUT_BOXES = [(2238, 332, 2437, 434), (1203, 2067, 1521, 2184)]
SKIP_BOXES = [(2440, 550, 3300, 1450)]  # BART's own service legends (the app draws its own)
LINE_COLORS = {"#ed1c24": "red", "#f89c0e": "orange", "#fee702": "yellow", "#4dbd38": "green", "#039adc": "blue"}
CONTEXT = {"#d9e2e4", "#d8e2e5"}  # other transit systems, drawn faintly on BART's map; left out here


def color(c):
    if not c or c == "none":
        return None
    v = [float(x) for x in re.findall(r"[\d.]+", c)]
    return "#%02x%02x%02x" % tuple(round(x * 2.55) for x in v)


def mul(a, b):
    return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
            a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]


def parse_transform(s):
    m = [1, 0, 0, 1, 0, 0]
    for name, args in re.findall(r"(\w+)\(([^)]*)\)", s or ""):
        v = [float(x) for x in re.split(r"[ ,]+", args.strip())]
        if name == "matrix":
            m = mul(m, v)
        elif name == "translate":
            m = mul(m, [1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0])
        elif name == "scale":
            m = mul(m, [v[0], 0, 0, v[1] if len(v) > 1 else v[0], 0, 0])
    return m


def read_paths(svg_path):
    ns = "{http://www.w3.org/2000/svg}"
    out = []

    def walk(el, m):
        m = mul(m, parse_transform(el.get("transform")))
        tag = el.tag.replace(ns, "")
        if tag in ("defs", "clipPath", "mask", "pattern", "symbol"):
            return
        if tag == "path" and el.get("d"):
            toks = re.findall(r"[MLCZ]|-?[\d.]+(?:e-?\d+)?", el.get("d"))
            cmds, i, cmd = [], 0, None
            while i < len(toks):
                if toks[i] in "MLCZ":
                    cmd = toks[i]
                    i += 1
                if cmd == "Z":
                    cmds.append(("Z",))
                    continue
                n = {"M": 2, "L": 2, "C": 6}[cmd]
                v = [float(x) for x in toks[i:i + n]]
                i += n
                cmds.append((cmd, *[(m[0] * v[k] + m[2] * v[k + 1] + m[4], m[1] * v[k] + m[3] * v[k + 1] + m[5]) for k in range(0, n, 2)]))
            out.append({"stroke": color(el.get("stroke")), "fill": color(el.get("fill")), "sw": el.get("stroke-width"),
                        "dash": el.get("stroke-dasharray"), "cmds": cmds, "scale": math.hypot(m[0], m[1])})
        for c in el:
            walk(c, m)

    walk(ET.parse(svg_path).getroot(), [1, 0, 0, 1, 0, 0])
    return out


def to_d(p):
    s = []
    for c in p["cmds"]:
        s.append("Z" if c[0] == "Z" else c[0] + " ".join("%.1f %.1f" % q for q in c[1:]))
    return "".join(s)


def bbox(p):
    pts = [q for c in p["cmds"] for q in c[1:]]
    xs, ys = [q[0] for q in pts], [q[1] for q in pts]
    return min(xs), min(ys), max(xs), max(ys)


def inside(b, box):
    return b[0] >= box[0] and b[1] >= box[1] and b[2] <= box[2] and b[3] <= box[3]


def read_words(pdf, tmp):
    out = os.path.join(tmp, "words.html")
    subprocess.run(["pdftotext", "-bbox", pdf, out], check=True)
    words = []
    for m in re.finditer(r'xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>', open(out, encoding="utf-8").read()):
        words.append([float(m[1]), float(m[2]), float(m[3]), float(m[4]), html.unescape(m[5])])
    words.sort(key=lambda w: (round(w[1]), w[0]))
    groups = []  # join words on the same baseline into phrases
    for w in words:
        for g in groups:
            if abs(g[1] - w[1]) < 3 and abs(g[3] - w[3]) < 3 and 0 <= w[0] - g[2] < 40:
                g[2], g[4] = w[2], g[4] + " " + w[4]
                break
        else:
            groups.append(list(w))
    return groups


def main():
    if "--refresh" in sys.argv or not os.path.exists(PDF_PATH):
        os.makedirs(os.path.dirname(PDF_PATH), exist_ok=True)
        print("Downloading", PDF_URL)
        with urllib.request.urlopen(PDF_URL, timeout=120) as r, open(PDF_PATH, "wb") as f:
            f.write(r.read())
    with tempfile.TemporaryDirectory() as tmp:
        svg = os.path.join(tmp, "map.svg")
        subprocess.run(["pdftocairo", "-svg", PDF_PATH, svg], check=True)
        paths = read_paths(svg)
        groups = read_words(PDF_PATH, tmp)

    vx, vy, vw, vh = VIEWBOX
    view = (vx, vy, vx + vw, vy + vh)

    # Land is the large white compound shape; water is the background.
    land = max((p for p in paths if p["fill"] == "#ffffff" and not p["stroke"]), key=lambda p: len(p["cmds"]))

    lines, decor = {}, []
    for p in paths:
        if p["stroke"] in LINE_COLORS and p["sw"] == "12.771" and len(p["cmds"]) > 3:
            lines[LINE_COLORS[p["stroke"]]] = to_d(p)
        elif p["stroke"] == "#b0bec6" and p["sw"] == "12.771":
            lines["oak"] = to_d(p)
    for p in paths:
        if p is land or p["stroke"] in CONTEXT or p["fill"] in CONTEXT:
            continue
        b = bbox(p)
        if b[2] - b[0] > 400 or b[3] - b[1] > 400 or not inside(b, view) or b[3] > 2420:
            continue
        if any(inside(b, box) for box in SKIP_BOXES):
            continue
        if p["stroke"] == "#ffffff" and not p["fill"]:
            continue
        if p["stroke"] == "#b0bec6" and p["sw"] != "12.771" and p["sw"] != "22":
            continue  # future stations
        if p["stroke"] in LINE_COLORS and p["sw"] == "12.771" and len(p["cmds"]) > 3:
            continue
        if p["stroke"] == "#b0bec6" and p["sw"] == "12.771":
            continue
        if p["stroke"] == "#4f585e" and len(p["cmds"]) == 2:
            kind = "tick"
        else:
            kind = "icon"
        item = {"d": to_d(p), "k": kind}
        if p["fill"]:
            item["f"] = p["fill"]
        if p["stroke"]:
            item["s"], item["w"] = p["stroke"], round(float(p["sw"] or 1) * p["scale"], 2)
        if p["dash"]:
            item["dash"] = p["dash"]
        decor.append(item)

    for item in decor:
        # Ticks, transfer symbols and terminal badges belong to the nearest station (for highlighting).
        nums = [float(x) for x in re.findall(r"-?[\d.]+", item["d"])]
        xs, ys = nums[0::2], nums[1::2]
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        sid = min(ANCHORS, key=lambda s: math.hypot(ANCHORS[s][0] - cx, ANCHORS[s][1] - cy))
        if math.hypot(ANCHORS[sid][0] - cx, ANCHORS[sid][1] - cy) < (60 if item["k"] == "tick" else 45):
            item["st"] = sid

    def take(text, near=None, min_h=40, anywhere=False):
        cands = [g for g in groups if g[4] == text and g[3] - g[1] >= min_h and (anywhere or inside(g[:4], view))]
        if near:
            cands.sort(key=lambda g: math.hypot((g[0] + g[2]) / 2 - near[0], (g[1] + g[3]) / 2 - near[1]))
        if not cands:
            sys.exit(f"Label not found on the map: {text!r}")
        return cands[0]

    def text_item(g, anchor_x=None):
        x0, y0, x1, y1, t = g
        h = y1 - y0
        if anchor_x is None or x0 <= anchor_x <= x1:
            a, x = "middle", (x0 + x1) / 2
        elif x1 < anchor_x:
            a, x = "end", x1
        else:
            a, x = "start", x0
        return {"t": t, "x": round(x, 1), "y": round(y0 + h * 0.79, 1), "size": round(h * 0.86, 1), "a": a,
                "bold": h >= 55, "w": round(x1 - x0, 1), "y0": round(y0, 1), "h": round(h, 1)}

    stations = {}
    for sid, (ax, ay) in ANCHORS.items():
        labs = [text_item(take(t, (ax, ay)), ax) for t in LABELS[sid]]
        stations[sid] = {"x": ax, "y": ay, "label": labs}
    # Multi-line labels share one alignment, taken from the widest line.
    for s in stations.values():
        if len(s["label"]) > 1:
            a = max(s["label"], key=lambda l: l["w"])["a"]
            for l in s["label"]:
                x0 = l["x"] - (l["w"] / 2 if l["a"] == "middle" else l["w"] if l["a"] == "end" else 0)
                l["a"], l["x"] = a, round(x0 + (l["w"] / 2 if a == "middle" else l["w"] if a == "end" else 0), 1)
    for sid, note in (("MCAR", NOTES[0]), ("19TH", NOTES[1])):
        g = take(note, (stations[sid]["x"] + 500, stations[sid]["y"]), min_h=25)
        n = text_item(g)
        n.update(a="start", x=round(g[0], 1), note=True)
        stations[sid]["label"].append(n)

    regions = []
    for r in REGIONS:
        g = take(r, min_h=70)
        regions.append({"t": r, "x": round((g[0] + g[2]) / 2, 1), "y": round(g[1] + (g[3] - g[1]) * 0.79, 1),
                        "size": round((g[3] - g[1]) * 0.86, 1), "w": round(g[2] - g[0], 1)})
    # BART places SAN JOSÉ below the extension, which is outside this view, so it goes beside Berryessa instead.
    sj = take("SAN JOSÉ", min_h=70, anywhere=True)
    regions.append({"t": "SAN JOSÉ", "x": 1985, "y": 2465, "size": round((sj[3] - sj[1]) * 0.86, 1), "w": round(sj[2] - sj[0], 1)})

    callouts = []
    for box in CALLOUT_BOXES:
        for g in groups:
            if inside(g[:4], box):
                callouts.append({"t": g[4], "x": round((g[0] + g[2]) / 2, 1), "y": round(g[1] + (g[3] - g[1]) * 0.8, 1),
                                 "size": round((g[3] - g[1]) * 0.86, 1), "w": round(g[2] - g[0], 1), "bold": g[4].isupper(), "white": g[1] < box[1] + 33 and box[1] == 2067})

    # Sample icons for the map key, taken from stations that use them (frame + glyph, moved to the origin).
    key_icons = {}
    for name, (kx, ky) in {"rail": (650, 335), "light": (652, 1273), "parking": (549, 2095)}.items():
        parts = [p for p in paths if p["fill"] in ("#ffffff", "#4f585e", "#4f595f") and p is not land
                 and abs((bbox(p)[0] + bbox(p)[2]) / 2 - kx) < 12 and abs((bbox(p)[1] + bbox(p)[3]) / 2 - ky) < 12]
        b0 = bbox(parts[0])
        key_icons[name] = {"ox": round(b0[0], 1), "oy": round(b0[1], 1),
                           "parts": [{"d": to_d(p), "f": p["fill"], **({"s": p["stroke"], "w": round(float(p["sw"]) * p["scale"], 2)} if p["stroke"] else {})} for p in parts]}

    out = {"source": PDF_URL, "keyIcons": key_icons, "viewBox": VIEWBOX, "land": to_d(land), "lines": lines, "decor": decor,
           "stations": stations, "regions": regions, "callouts": callouts}
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        f.write("// Generated by tools/build_map.py from BART's system map PDF. Do not edit by hand.\n")
        f.write("window.BART_MAP = ")
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
        f.write(";\n")
    print(f"Wrote {OUT_PATH}: {len(lines)} lines, {len(decor)} symbols, {len(stations)} stations, {os.path.getsize(OUT_PATH) // 1024} KB")


if __name__ == "__main__":
    main()
