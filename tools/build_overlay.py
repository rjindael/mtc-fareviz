#!/usr/bin/env python3
"""Build overlay.js: where Caltrain, Capitol Corridor, SMART, VTA light rail and the ferries go
on the BART map (coordinates are the PDF points used by map.js).

Usage: python3 tools/build_overlay.py   (run after tools/build_transit.py)

Stations that BART's map already shows (as faint context) are pinned to those spots; the rest
are spaced between them by real distance. VTA light rail uses a projection fitted to its
pinned stations. Ferry terminals and the parts of lines beyond the edge of BART's map are
placed by hand below.
"""
import json, math, os, subprocess, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

PINS = {
    # Caltrain (positions of the station dots on BART's map; the South County end is extended)
    "CT:san-francisco": (1062, 1480), "CT:22nd-street": (1069, 1581), "CT:bayshore": (1119, 1857),
    "CT:south-san-francisco": (1119, 1947), "CT:san-bruno": (1130, 2047), "CT:millbrae": (1250, 2222),
    "CT:broadway": (1292, 2271), "CT:burlingame": (1317, 2296), "CT:san-mateo": (1347, 2326),
    "CT:hayward-park": (1377, 2356), "CT:hillsdale": (1407, 2387), "CT:belmont": (1438, 2417),
    "CT:san-carlos": (1468, 2447), "CT:redwood-city": (1498, 2477), "CT:menlo-park": (1528, 2507),
    "CT:palo-alto": (1558, 2537), "CT:california-avenue": (1603, 2544), "CT:san-antonio": (1660, 2544),
    "CT:mountain-view": (1725, 2544), "CT:sunnyvale": (1813, 2544), "CT:lawrence": (1911, 2544),
    "CT:santa-clara": (2024, 2595), "CT:san-jose-diridon": (2209, 2644), "CT:tamien": (2434, 2644),
    "CT:capitol": (2639, 2644), "CT:blossom-hill": (2787, 2681), "CT:morgan-hill": (3120, 3015),
    "CT:san-martin": (3320, 3215), "CT:gilroy": (3520, 3415),
    # ACE (BART's map shows it to Livermore; past the edge it runs on to Stockton)
    "ACE:pleasanton": (2743, 1758), "ACE:livermore": (2970, 1758), "ACE:vasco-rd": (3170, 1758),
    "ACE:tracy": (3399, 1758), "ACE:lathrop-manteca": (3629, 1528), "ACE:stockton-robert-j-cabral": (3629, 1228),
    # Capitol Corridor
    "AMTK:richmond": (947, 401), "AMTK:berkeley": (1135, 677), "AMTK:emeryville": (1365, 949),
    "AMTK:oakland": (1404, 1284), "AMTK:oakland-coliseum-airport": (1619, 1500), "AMTK:hayward": (1996, 1876),
    "AMTK:fremont": (2129, 2054), "AMTK:santa-clara-great-america": (1984, 2457), "AMTK:santa-clara": (2010, 2610),
    "AMTK:san-jose": (2209, 2662), "AMTK:martinez": (1781, 140), "AMTK:suisun-fairfield": (1960, -340),
    # North across Suisun Bay, north-east to Davis, east to Sacramento, north-east into the foothills:
    # about half the real distance, so Sacramento reads as far away without leaving the map.
    "AMTK:fairfield-vacaville": (1960, -420), "AMTK:davis": (2300, -800), "AMTK:sacramento": (2700, -800),
    "AMTK:roseville": (2810, -910), "AMTK:rocklin": (2900, -1000), "AMTK:auburn": (3010, -1110),
    # SMART (north of Marin Civic Center it runs off BART's map)
    "SMART:larkspur": (287, 389), "SMART:san-rafael": (300, 330), "SMART:marin-civic-center": (300, 230),
    "SMART:novato-hamilton": (300, 130), "SMART:novato-downtown": (300, 30), "SMART:novato-san-marin": (300, -70),
    "SMART:petaluma-downtown": (300, -170), "SMART:petaluma-north": (300, -270), "SMART:cotati": (300, -370),
    "SMART:rohnert-park": (300, -470), "SMART:santa-rosa-downtown": (300, -570), "SMART:santa-rosa-north": (300, -670),
    "SMART:sonoma-county-airport": (300, -770), "SMART:windsor": (300, -870),
    # Ferries
    "SFBF:san-francisco-ferry-building": (1124, 1212), "GGF:san-francisco-ferry-building": (1124, 1212),
    "SFBF:oakland-ferry-terminal": (1445, 1305), "SFBF:main-street-alameda-ferry-terminal": (1335, 1335),
    "SFBF:alameda-seaplane-lagoon-ferry-terminal": (1380, 1412), "SFBF:harbor-bay-ferry-terminal": (1500, 1575),
    "SFBF:south-san-francisco-ferry-terminal": (1272, 1950), "SFBF:richmond-ferry-terminal": (948, 560),
    "SFBF:vallejo-ferry-terminal": (780, -366), "SFBF:mare-island-ferry-terminal": (700, -366),
    "SFBF:oakland-jack-london-square-water-shuttle-dock": (1425, 1312),
    "SFBF:alameda-bohol-circle-immigrant-park-dock": (1405, 1322),
    "GGF:larkspur-ferry-terminal": (382, 410), "GGF:sausalito-ferry-landing": (432, 800),
    "GGF:tiburon-ferry-landing": (660, 792), "GGF:angel-island-ferry-landing": (760, 875),
    # VTA stations BART's map shows (the rest are projected)
    }
# Stations that are one place on a transit map. A BART member keeps BART's marker; other
# complexes get one shared position.
COMPLEXES = [
    ("Millbrae", ["BART:MLBR", "CT:millbrae"], None),
        ("Milpitas", ["BART:MLPT", "VTA:milpitas"], None),
    ("Embarcadero", ["BART:EMBR", "MUNI:embarcadero"], None),
    ("Montgomery", ["BART:MONT", "MUNI:montgomery"], None),
    ("Powell", ["BART:POWL", "MUNI:powell", "MUNI:union-square-market-st"], None),
    ("Civic Center", ["BART:CIVC", "MUNI:civic-center"], None),
    ("Glen Park", ["BART:GLEN", "MUNI:san-jose-ave-glen-park"], None),
    ("Balboa Park", ["BART:BALB", "MUNI:balboa-park-bart-mezzanine-level"], None),
    ("4th & King", ["CT:san-francisco", "MUNI:4th-st-king-st", "MUNI:king-st-4th-st"], (1062, 1480)),
    ("Richmond", ["BART:RICH", "AMTK:richmond"], None),
    ("Coliseum", ["BART:COLS", "AMTK:oakland-coliseum-airport"], None),
    ("Larkspur", ["SMART:larkspur", "GGF:larkspur-ferry-terminal"], (476, 408)),
    ("SF Ferry Building", ["SFBF:san-francisco-ferry-building", "GGF:san-francisco-ferry-building"], (1124, 1212)),
    ("Jack London Square", ["AMTK:oakland", "SFBF:oakland-ferry-terminal", "SFBF:oakland-jack-london-square-water-shuttle-dock"], (1402, 1318)),
    ("San Jose Diridon", ["CT:san-jose-diridon", "AMTK:san-jose", "VTA:diridon", "ACE:san-jose-diridon"], (2209, 2650)),
    ("Santa Clara", ["CT:santa-clara", "AMTK:santa-clara", "ACE:santa-clara"], (2018, 2600)),
    ("Fremont Centerville", ["AMTK:fremont", "ACE:fremont"], (2129, 2054)),
    ("Mountain View", ["CT:mountain-view", "VTA:mountain-view"], (1725, 2544)),
    ("Tamien", ["CT:tamien", "VTA:tamien"], (2434, 2650)),
            ("Great America", ["AMTK:santa-clara-great-america", "VTA:great-america", "ACE:great-america-parkway"], (1991, 2448)),
]
# VTA light rail, laid out by hand around San José so it meets BART, Caltrain and Amtrak where it really does.
VTA_LAYOUT = {
    # Orange: Mountain View up to a row through Great America, then north-east to Milpitas and east to Alum Rock
    "mountain-view": (1725, 2544), "whisman": (1749, 2520), "middlefield": (1773, 2496), "bayshore-nasa": (1797, 2472),
    "moffett-park": (1821, 2448), "lockheed-martin": (1845, 2448), "borregas": (1869, 2448), "crossman": (1893, 2448),
    "fair-oaks": (1917, 2448), "vienna": (1941, 2448), "reamwood": (1965, 2448), "old-ironsides": (1978, 2448),
    "great-america": (1991, 2448), "lick-mill": (2040, 2448), "champion": (2090, 2448), "baypointe": (2140, 2448),
    "cisco": (2180, 2408), "alder": (2220, 2368), "great-mall": (2260, 2328), "milpitas": (2315, 2273),
    "cropley": (2490, 2322), "hostetter": (2525, 2322), "berryessa": (2560, 2322), "penitencia-creek": (2595, 2322),
    "mckee": (2630, 2322), "alum-rock": (2665, 2322),
    # Green/Blue trunk: Tasman south-east across Caltrain, then down through downtown San José
    "tasman": (2115, 2473), "river-oaks": (2155, 2473), "orchard": (2195, 2473), "bonaventura": (2235, 2473),
    "component": (2275, 2473), "karina": (2320, 2473), "metro-airport": (2320, 2508), "gish": (2320, 2524),
    "civic-center": (2320, 2540), "japantown-ayer": (2320, 2556), "saint-james": (2320, 2572),
    "santa-clara": (2320, 2588), "san-antonio": (2320, 2604), "convention-center": (2320, 2620),
    # Green: up to Diridon (linked to Caltrain/Amtrak), then south-west to Winchester
    "san-fernando": (2265, 2620), "diridon": (2209, 2650), "race": (2180, 2770), "fruitdale": (2150, 2800),
    "bascom": (2120, 2830), "hamilton": (2090, 2860), "campbell": (2060, 2890), "winchester": (2030, 2920),
    # Blue: up to Tamien (linked to Caltrain), then south-east to Santa Teresa
    "children-s-discovery-museum": (2360, 2620), "virginia": (2398, 2620), "tamien": (2434, 2650),
    "curtner": (2440, 2760), "capitol": (2475, 2795), "branham": (2510, 2830), "ohlone-chynoweth": (2545, 2865),
    "blossom-hill": (2580, 2900), "snell": (2615, 2935), "cottle": (2650, 2970), "santa-teresa": (2685, 3005),
}
# VTA platforms drawn apart from their complex's main point (joined by a transfer link).
VTA_APART = {"VTA:milpitas"}
MIN_GAP = 58  # minimum distance between neighbouring VTA stations after spreading them out

# Stations with parking (Caltrain and Capitol Corridor station lots, commuter ferry terminals).
PARKING = [
    *("CT:" + n for n in ["bayshore", "south-san-francisco", "san-bruno", "millbrae", "broadway", "burlingame", "san-mateo",
                          "hayward-park", "hillsdale", "belmont", "san-carlos", "redwood-city", "menlo-park", "palo-alto",
                          "california-avenue", "san-antonio", "mountain-view", "sunnyvale", "lawrence", "santa-clara",
                          "san-jose-diridon", "tamien", "capitol", "blossom-hill", "morgan-hill", "san-martin", "gilroy"]),
    "ACE:pleasanton", "ACE:livermore", "ACE:vasco-rd", "ACE:tracy", "ACE:lathrop-manteca", "ACE:stockton-robert-j-cabral",
    *("AMTK:" + n for n in ["auburn", "rocklin", "roseville", "sacramento", "davis", "fairfield-vacaville", "suisun-fairfield",
                            "martinez", "emeryville", "oakland", "hayward", "fremont", "santa-clara-great-america",
                            "santa-clara", "san-jose"]),
    "SFBF:vallejo-ferry-terminal", "SFBF:harbor-bay-ferry-terminal", "SFBF:main-street-alameda-ferry-terminal",
    "SFBF:alameda-seaplane-lagoon-ferry-terminal", "SFBF:richmond-ferry-terminal", "SFBF:south-san-francisco-ferry-terminal",
    "GGF:larkspur-ferry-terminal",
]

# Bends for segments whose straight line would cut across the map: (from, to): [points]
BENDS = {
    # The N carries on a little past Embarcadero, crosses BART square-on and runs down the waterfront.
    ("MUNI:embarcadero", "MUNI:the-embarcadero-folsom-st"): [(990.4, 1196.9), (1016, 1171.3), (1100, 1255.3)],  # from the N's own lane
    ("SFBF:main-street-alameda-ferry-terminal", "SFBF:south-san-francisco-ferry-terminal"): [(1300, 1300), (1212, 1300), (1212, 1412), (1212, 1500), (1300, 1588), (1300, 1922)],
    ("SFBF:san-francisco-ferry-building", "SFBF:main-street-alameda-ferry-terminal"): [(1212, 1300), (1300, 1300)],
    ("SFBF:oakland-ferry-terminal", "SFBF:san-francisco-ferry-building"): [(1318, 1318), (1300, 1300), (1212, 1300)],
    ("SFBF:main-street-alameda-ferry-terminal", "SFBF:oakland-ferry-terminal"): [(1352, 1318)],
    ("SFBF:san-francisco-ferry-building", "SFBF:alameda-seaplane-lagoon-ferry-terminal"): [(1212, 1300), (1212, 1412)],
    ("SFBF:san-francisco-ferry-building", "SFBF:harbor-bay-ferry-terminal"): [(1212, 1300), (1212, 1412), (1212, 1500), (1425, 1500)],
    ("SFBF:san-francisco-ferry-building", "SFBF:south-san-francisco-ferry-terminal"): [(1212, 1300), (1212, 1412), (1212, 1500), (1300, 1588), (1300, 1922)],
    ("SFBF:oakland-ferry-terminal", "SFBF:south-san-francisco-ferry-terminal"): [(1318, 1318), (1300, 1300), (1212, 1300), (1212, 1412), (1212, 1500), (1300, 1588), (1300, 1922)],
    ("SFBF:san-francisco-ferry-building", "SFBF:richmond-ferry-terminal"): [(1124, 1150), (850, 876), (850, 560)],
    ("SFBF:san-francisco-ferry-building", "SFBF:vallejo-ferry-terminal"): [(1124, 1150), (850, 876), (850, 560), (740, 450), (740, -326)],
    ("SFBF:mare-island-ferry-terminal", "SFBF:vallejo-ferry-terminal"): [(740, -326)],
    ("GGF:san-francisco-ferry-building", "GGF:sausalito-ferry-landing"): [(990, 1078), (852, 940), (475, 940), (475, 843)],
    ("GGF:san-francisco-ferry-building", "GGF:tiburon-ferry-landing"): [(990, 1078), (852, 940), (700, 940), (700, 832)],
    ("GGF:angel-island-ferry-landing", "GGF:san-francisco-ferry-building"): [(760, 940), (852, 940), (990, 1078)],
    ("GGF:larkspur-ferry-terminal", "GGF:san-francisco-ferry-building"): [(640, 408), (852, 620), (852, 940), (990, 1078)],
    ("GGF:sausalito-ferry-landing", "GGF:tiburon-ferry-landing"): [(475, 843), (475, 940), (700, 940), (700, 832)],
    ("GGF:angel-island-ferry-landing", "GGF:sausalito-ferry-landing"): [(760, 940), (475, 940), (475, 843)],
    ("GGF:angel-island-ferry-landing", "GGF:tiburon-ferry-landing"): [(760, 940), (700, 940), (700, 832)],
    ("GGF:larkspur-ferry-terminal", "GGF:tiburon-ferry-landing"): [(640, 408), (700, 468), (700, 752)],
    ("AMTK:richmond", "AMTK:martinez"): [(1000, 330), (1210, 140)],
    ("AMTK:emeryville", "AMTK:berkeley"): [(1365, 905)],
    ("AMTK:emeryville", "AMTK:oakland"): [(1365, 1240)],
    ("AMTK:fremont", "AMTK:santa-clara-great-america"): [(2129, 2310)],
    ("AMTK:martinez", "AMTK:suisun-fairfield"): [(1920, 140)],
    ("CT:san-francisco", "CT:22nd-street"): [], ("CT:22nd-street", "CT:bayshore"): [(1069, 1640), (1119, 1700)],
    ("CT:santa-clara-great-america", "CT:santa-clara"): [],
}
# Geography beyond BART's map, drawn the way BART draws water: straight and 45° shores with rounded corners.
WATER = [
    # San Pablo Bay, Carquinez Strait and Suisun Bay (Vallejo sits on the north shore)
    [(354, 60), (354, -200), (520, -366), (900, -366), (1020, -246), (1760, -246), (1820, -306), (2080, -306),
     (2080, -166), (1800, -166), (1760, -186), (1020, -186), (896, -62), (896, 60)],  # ends overlap BART's own water: no seam
    # Pacific coast, Point Reyes to Monterey Bay
    # (it runs out to "infinity" west and south, so zooming out never shows the edge of the ocean)
    [(-60000, -60000), (-420, -60000), (-420, -620), (-140, -340), (-140, 470), (2, 612), (2, 2914), (578, 2914),
     (578, 3260), (900, 3582), (1320, 3582), (1320, 4020), (1140, 4200), (1140, 5200), (6000, 60000), (-60000, 60000)],
    # Marin: Richardson Bay, between Sausalito (west shore) and the Tiburon peninsula
    [(430, 920), (430, 760), (480, 710), (520, 710), (520, 920)],
]
# Plain water laid under our coastline where BART's own map edge would otherwise peek through (no rounding).
WATER_PATCHES = [
    [(-200, 455), (-140, 455), (40, 635), (210, 635), (430, 855), (430, 960), (-200, 960)],  # Marin's south-west shore
    [(520, 876), (700, 876), (700, 960), (520, 960)],  # under the Tiburon side of Richardson Bay
]
RIVERS = []
REGIONS = [["SONOMA", -170, -780], ["NAPA", 1300, -600], ["SACRAMENTO", 3020, -600],
           ["MARIN", 160, 560], ["SANTA CRUZ", 1500, 3450], ["MONTEREY BAY", 760, 3900], ["SOUTH COUNTY", 3520, 3560]]
# Land drawn over BART's own shoreline where it meets ours: Marin from the coast to Sausalito, with Richardson Bay cut in.
LAND = [[(-140, 200), (-140, 470), (40, 650), (210, 650), (430, 870), (430, 760), (480, 710), (520, 710), (520, 870),
         (560, 870), (560, 560), (430, 430), (300, 200)]]
# Angel Island
ISLANDS = [[(725, 800), (755, 785), (795, 785), (820, 810), (820, 850), (795, 875), (755, 875), (725, 850)]]


# BART's map draws Caltrain, Capitol Corridor and SMART faintly; their paths (found by end points)
# become these lines, extended past the edge of the map with the points listed.
TRUNKS = {
    "CT": [((1061, 1482), (3023, 2916), False), "PINS:CT:gilroy"],
    "AMTK": ["PINS:AMTK:auburn", "PINS:AMTK:rocklin", "PINS:AMTK:roseville", "PINS:AMTK:sacramento", "PINS:AMTK:davis",
             [1960, -460], "PINS:AMTK:fairfield-vacaville", "PINS:AMTK:suisun-fairfield", ((1960, 11), (1365, 1135), False),
             ((2211, 2676), (1365, 1141), True)],
    "ACE": [((2211, 2660), (3399, 1758), False), "PINS:ACE:lathrop-manteca", "PINS:ACE:stockton-robert-j-cabral"],
}


# Market Street subway runs beside BART (north-west of it), then on to West Portal.
MUNI_LAYOUT = {
    "embarcadero": (1001, 1207.5), "montgomery": (948, 1260.5), "powell": (895, 1313.5), "civic-center": (842.5, 1366),
    "van-ness": (789.5, 1419), "church": (736.5, 1472), "castro": (683.5, 1525), "forest-hill": (630.5, 1578), "west-portal": (577.5, 1631),
    # N Judah and J Church leave the subway at Duboce
    "duboce-ave-church-st": (750, 1419), "church-st-duboce-ave": (750, 1419), "judah-la-playa-ocean-beach": (269, 1419),
    "san-jose-ave-glen-park": (750, 1680), "san-jose-ave-ocean-ave": (750, 1735), "san-jose-ave-niagra-ave": (750, 1780),
    "balboa-park-bart-mezzanine-level": (750, 1754.5), "san-jose-ave-geneva-ave": (750, 1800),
    # N along the waterfront to 4th & King
    "the-embarcadero-folsom-st": (1100, 1307), "the-embarcadero-brannan-st": (1100, 1370), "king-st-2nd-st": (1100, 1442),
    # T Third Street: Chinatown across Market to 4th & King, then south to Sunnydale
    "chinatown-rose-pak": (840, 1205), "union-square-market-st": (935, 1300), "yerba-buena-moscone": (985, 1350),
    "4th-brannan": (1062, 1427), "fourth-street-brannan": (1062, 1427), "third-street-mission-rock-st": (1140, 1558),
    "bayshore-blvd-sunnydale-ave": (1140, 1880),
    # L Taraval west to the Zoo
    "ulloa-st-west-portal-ave": (577.5, 1631), "ulloa-st-lenox-way": (577.5, 1631), "47th-ave-cutler-ave": (269, 1631), "wawona-46th-ave-sf-zoo": (290, 1631),
    # K Ingleside: down Junipero Serra, east on Ocean Ave to Balboa Park
    "west-portal-sloat-st-francis-circle": (545, 1663), "junipero-serra-blvd-ocean-ave": (545, 1685), "ocean-ave-victoria-st": (545, 1730),
    "ocean-ave-jules-ave": (569, 1754),
    # M Ocean View: 19th Ave, Randolph, Broad, back up San Jose Ave
    "19th-ave-randolph-st": (435, 1773), "randolph-st-arch-st": (435, 1800), "randolph-st-bright-st": (465, 1830),
    "broad-st-orizaba-ave": (520, 1830), "orizaba-ave-broad-st": (520, 1830), "broad-st-capitol-ave": (575, 1830),
    "broad-st-plymouth-ave": (630, 1830), "san-jose-ave-farallones-st": (675, 1830), "san-jose-ave-lakeview-ave": (720, 1830),
}


def flatten(cmds):
    out, cur = [], None
    for c in cmds:
        if c[0] in "ML":
            cur = c[1]; out.append(cur)
        elif c[0] == "C":
            p0, (p1, p2, p3) = cur, c[1:]
            for i in range(1, 9):
                t = i / 8; m = 1 - t
                out.append((m ** 3 * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t ** 3 * p3[0],
                            m ** 3 * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t ** 3 * p3[1]))
            cur = p3
    return out


def pdf_context_paths():
    import build_map
    pdf = build_map.PDF_PATH
    with tempfile.TemporaryDirectory() as tmp:
        svg = os.path.join(tmp, "m.svg")
        subprocess.run(["pdftocairo", "-svg", pdf, svg], check=True)
        return [flatten(p["cmds"]) for p in build_map.read_paths(svg) if p["stroke"] == "#d9e2e4" and p["cmds"]]


def resample(pts, step=6):
    out = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        d = math.hypot(b[0] - a[0], b[1] - a[1]); n = max(1, int(d // step))
        out += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(1, n + 1)]
    return out


def octilinear(a, b, r=24):
    """Two-leg route a→b with one 45° or 90° bend, rounded like BART's lines."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    if abs(abs(dx) - abs(dy)) < 0.5 or abs(dx) < 0.5 or abs(dy) < 0.5:
        return [a, b]
    sx, sy = math.copysign(1, dx), math.copysign(1, dy)
    mid = (b[0] - sx * abs(dy), a[1]) if abs(dx) > abs(dy) else (a[0], b[1] - sy * abs(dx))
    return fillet([a, mid, b], r)


def fillet(pts, r):
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        p, c, n = pts[i - 1], pts[i], pts[i + 1]
        d1, d2 = math.hypot(c[0] - p[0], c[1] - p[1]), math.hypot(n[0] - c[0], n[1] - c[1])
        k = min(r, d1 / 2, d2 / 2)
        s = (c[0] + (p[0] - c[0]) * k / d1, c[1] + (p[1] - c[1]) * k / d1) if d1 else c
        e = (c[0] + (n[0] - c[0]) * k / d2, c[1] + (n[1] - c[1]) * k / d2) if d2 else c
        for j in range(7):
            t = j / 6
            out.append(((1 - t) ** 2 * s[0] + 2 * (1 - t) * t * c[0] + t * t * e[0], (1 - t) ** 2 * s[1] + 2 * (1 - t) * t * c[1] + t * t * e[1]))
    out.append(pts[-1])
    return out


def smooth(pts, n=10):
    """Catmull-Rom curve through the points (ferry routes)."""
    if len(pts) < 3:
        return pts
    P = [pts[0]] + pts + [pts[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for j in range(n):
            t = j / n
            out.append(tuple(0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t
                                    + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t ** 3) for k in range(2)))
    out.append(pts[-1])
    return out


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def fit_affine(pairs):
    """Least squares (lat, lon) -> (x, y)."""
    import itertools
    n = len(pairs)
    A = [[lon, lat, 1] for (lat, lon), _ in pairs]
    out = []
    for k in range(2):
        b = [xy[k] for _, xy in pairs]
        # normal equations 3x3
        M = [[sum(A[i][r] * A[i][c] for i in range(n)) for c in range(3)] for r in range(3)]
        v = [sum(A[i][r] * b[i] for i in range(n)) for r in range(3)]
        # Gaussian elimination
        for c in range(3):
            p = max(range(c, 3), key=lambda r: abs(M[r][c]))
            M[c], M[p], v[c], v[p] = M[p], M[c], v[p], v[c]
            for r in range(3):
                if r != c:
                    f = M[r][c] / M[c][c]
                    M[r] = [M[r][j] - f * M[c][j] for j in range(3)]
                    v[r] -= f * v[c]
        out.append([v[r] / M[r][r] for r in range(3)])
    return lambda lat, lon: (out[0][0] * lon + out[0][1] * lat + out[0][2], out[1][0] * lon + out[1][1] * lat + out[1][2])


def main():
    src = open(os.path.join(ROOT, "transit.js"), encoding="utf-8").read()
    T = json.loads(src[src.index("{"):src.rstrip().rstrip(";").rindex("}") + 1])
    st = T["stations"]
    ids = [s[0] for s in st]
    ll = {s[0]: (s[2], s[3]) for s in st}
    ag = {s[0]: s[4] for s in st}
    pos = {k: v for k, v in PINS.items() if k in ll}
    missing = [k for k in PINS if k not in ll]
    if missing:
        print("Pins for unknown stations (check names):", missing)

    import build_map
    # Muni Metro: a schematic in the style of Muni's own map. Corners and junctions are pinned;
    # stops between them are spaced along the straight runs.
    for k, v in MUNI_LAYOUT.items():
        if "MUNI:" + k in ll:
            pos["MUNI:" + k] = v
    # Each Muni line's full run spaces its stops evenly between the pinned corners, as Muni's own map does.
    longest = {}
    for p in T["patterns"]:
        r = T["routes"][p["r"]]
        if r[0] == "MUNI" and len(p["s"]) > len(longest.get(r[1].strip(), [])):
            longest[r[1].strip()] = [ids[i] for i in p["s"]]
    muni_main = set()
    for seq in longest.values():
        muni_main.update(seq)
        pinned = [i for i, sid in enumerate(seq) if sid in pos]
        for i0, i1 in zip(pinned, pinned[1:]):
            (ax, ay), (bx, by) = pos[seq[i0]], pos[seq[i1]]
            for k in range(i0 + 1, i1):
                if seq[k] not in pos:
                    f = (k - i0) / (i1 - i0)
                    pos[seq[k]] = (round(ax + (bx - ax) * f, 1), round(ay + (by - ay) * f, 1))
    vta = [s for s in ids if ag[s] == "VTA"]
    for s in vta:
        if s[4:] in VTA_LAYOUT:
            pos[s] = VTA_LAYOUT[s[4:]]
        else:
            print("VTA station not in layout:", s)

    # Station order on every pattern; interpolate stations without a pin between pinned ones.
    segs, gaps = {}, set()
    for p in T["patterns"]:
        r = T["routes"][p["r"]]
        if r[0] == "BART":
            continue
        seq = [ids[i] for i in p["s"]]
        for _ in range(2):
            for i, s in enumerate(seq):
                if s in pos:
                    continue
                a = next((j for j in range(i - 1, -1, -1) if seq[j] in pos), None)
                b = next((j for j in range(i + 1, len(seq)) if seq[j] in pos), None)
                if a is None or b is None:
                    continue
                d = [hav(ll[seq[j]], ll[seq[j + 1]]) for j in range(a, b)]
                f = sum(d[:i - a]) / (sum(d) or 1)
                pa, pb = pos[seq[a]], pos[seq[b]]
                pos[s] = (round(pa[0] + (pb[0] - pa[0]) * f, 1), round(pa[1] + (pb[1] - pa[1]) * f, 1))
        for a, b in zip(seq, seq[1:]):
            key = tuple(sorted((a, b)))
            segs.setdefault(key, set()).add(r[1].strip() if r[0] in ("VTA", "MUNI") else r[0])
        for i in range(len(seq)):
            for j in range(i + 2, len(seq)):
                gaps.add(tuple(sorted((seq[i], seq[j]))))
    # Express trains skip stations; only draw links between stations that are really adjacent.
    segs = {k: v for k, v in segs.items() if k not in gaps or k[0].startswith("SFBF") or k[0].startswith("GGF")}
    # Short-run variants of Muni lines stop at a few extra places; fold those onto the nearest regular stop.
    mains = [m for m in muni_main if m in pos]
    for sid in ids:
        if ag[sid] == "MUNI" and sid not in muni_main and sid in pos and mains:
            pos[sid] = min((pos[m] for m in mains), key=lambda q: (q[0] - pos[sid][0]) ** 2 + (q[1] - pos[sid][1]) ** 2)
    # The K's short runs on to Geneva (toward the yard) aren't shown; on Muni's map the K ends at Balboa Park.
    segs.pop(tuple(sorted(("MUNI:ocean-ave-ccsf-pedestrian-bridge", "MUNI:san-jose-ave-geneva-ave"))), None)
    # Only the N is shown along the waterfront past Embarcadero (the K and L turn there too, but Muni's map leaves them off).
    wf = tuple(sorted(("MUNI:embarcadero", "MUNI:the-embarcadero-folsom-st")))
    if wf in segs:
        segs[wf] = {"N"}
    # Complexes share one point.  (Trunk stations are snapped onto their line further down.)
    complexes = []
    fixed = set(PINS)
    for name, members, at in COMPLEXES:
        members = [m for m in members if m in ll]
        if at:
            for m in members:
                if m not in VTA_APART:
                    pos[m] = at
        fixed.update(members)
        bart = next((m for m in members if m.startswith("BART:")), None)
        cid = "X:" + "-".join(name.lower().replace("/", " ").split())
        complexes.append({"id": cid, "name": name, "members": members, "bart": bart, "pos": list(at) if at else None})
    # Spread out VTA stations so the light rail reads as a diagram, not a street map.
    free = []
    for _ in range(120):
        moved = False
        for i, a in enumerate(vta):
            for b in vta[i + 1:]:
                pa, pb = pos[a], pos[b]
                dx, dy = pb[0] - pa[0], pb[1] - pa[1]
                d = math.hypot(dx, dy) or 0.01
                if d >= MIN_GAP:
                    continue
                push = (MIN_GAP - d) / 2
                ux, uy = dx / d, dy / d
                if a in free:
                    pos[a] = (pa[0] - ux * push, pa[1] - uy * push); moved = True
                if b in free:
                    pos[b] = (pb[0] + ux * push, pb[1] + uy * push); moved = True
        if not moved:
            break
    pos = {k: (round(v[0], 1), round(v[1], 1)) for k, v in pos.items()}
    unplaced = sorted(s for s in ids if ag[s] != "BART" and s not in pos)
    if unplaced:
        print("Unplaced stations:", unplaced)

    def bends(a, b):
        if (a, b) in BENDS:
            return BENDS[(a, b)]
        if (b, a) in BENDS:
            return BENDS[(b, a)][::-1]
        return []

    # Trunk lines: one long path per system; stations snap onto it and segments follow it.
    ctx = pdf_context_paths()
    trunk = {}
    for agency, parts in TRUNKS.items():
        line = []
        for part in parts:
            if isinstance(part, str):
                line.append(PINS[part[5:]])
                continue
            if isinstance(part, list):  # a bend between pinned stations
                line.append(tuple(part))
                continue
            (sx, sy), (ex, ey), rev = part
            path = min(ctx, key=lambda q: math.hypot(q[0][0] - sx, q[0][1] - sy) + math.hypot(q[-1][0] - ex, q[-1][1] - ey))
            line += (path[::-1] if rev else path)
        # Corners between hand-placed points get BART-style rounding; then sample evenly.
        line = resample(fillet(line, 22), 5)
        cum = [0]
        for a, b in zip(line, line[1:]):
            cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        trunk[agency] = (line, cum)

    def snap(agency, sid):
        line, cum = trunk[agency]
        p = pos[sid]
        i = min(range(len(line)), key=lambda j: (line[j][0] - p[0]) ** 2 + (line[j][1] - p[1]) ** 2)
        return i, math.hypot(line[i][0] - p[0], line[i][1] - p[1])

    shared = {m for _, members, at in COMPLEXES if at for m in members if m not in VTA_APART}
    for sid in list(pos):
        agency = sid.split(":")[0]
        if agency in trunk and sid not in shared:
            i, d = snap(agency, sid)
            if d < 70:
                pos[sid] = tuple(round(v, 1) for v in trunk[agency][0][i])

    seg_out = []
    for (a, b), lines in sorted(segs.items()):
        if a not in pos or b not in pos:
            continue
        agency = a.split(":")[0]
        if agency in trunk:
            (ia, da), (ib, db) = snap(agency, a), snap(agency, b)
            if da < 70 and db < 70 and ia != ib:
                line = trunk[agency][0]
                pts = line[min(ia, ib):max(ia, ib) + 1]
                if ia > ib:
                    pts = pts[::-1]
                pts = [pos[a]] + pts[1:-1] + [pos[b]]
            else:
                pts = octilinear(pos[a], pos[b])
        elif agency in ("SFBF", "GGF"):
            pts = [pos[a]] + [tuple(v) for v in bends(a, b)] + [pos[b]]
        elif bends(a, b):  # hand-routed
            pts = fillet([pos[a]] + [tuple(v) for v in bends(a, b)] + [pos[b]], 16)
        else:  # VTA and Muni: 45°/90° bends between stations
            pts = octilinear(pos[a], pos[b], 10 if agency == "VTA" else 6)
        twin = None
        if agency == "MUNI":  # two stop records at one spot (Duboce & Church): draw their lines as one bundle
            twin = next((o for o in seg_out if o["a"].startswith("MUNI") and not o.get("hide") and {tuple(pos[o["a"]]), tuple(pos[o["b"]])} == {tuple(pos[a]), tuple(pos[b])}), None)
            if twin:
                twin["lines"] = sorted(set(twin["lines"]) | set(lines))
        seg_out.append({"a": a, "b": b, "lines": sorted(lines), "pts": [[round(x, 1), round(y, 1)] for x, y in pts],
                        "via": [list(v) for v in bends(a, b)], **({"hide": True} if agency == "MUNI" and twin else {})})
    def round_ring(ring, r):
        pts = fillet(ring + ring[:2], r)
        return [[round(x, 1), round(y, 1)] for x, y in pts[1:]]
    water = [[list(p) for p in w] for w in WATER_PATCHES] + [round_ring(w, 40) for w in WATER]
    islands = [round_ring(w, 18) for w in ISLANDS]
    # Extra Muni stop records sitting exactly on a regular stop: drawn by that stop, not again on top of it.
    main_spots = {tuple(pos[m]) for m in muni_main if m in pos}
    folded = sorted(sid for sid in pos if sid.startswith("MUNI:") and sid not in muni_main and tuple(pos[sid]) in main_spots)
    out = {"parking": PARKING, "pos": pos, "folded": folded, "segments": seg_out, "water": water, "islands": islands, "complexes": complexes,
           "rivers": RIVERS, "regions": REGIONS, "land": [round_ring(w, 30) for w in LAND]}
    with open(os.path.join(ROOT, "overlay.js"), "w", encoding="utf-8") as f:
        f.write("// Generated by tools/build_overlay.py. Do not edit by hand.\n")
        f.write("window.BART_OVERLAY = ")
        json.dump(out, f, separators=(",", ":"))
        f.write(";\n")
    print(f"Wrote overlay.js: {len(pos)} stations placed, {len(seg_out)} segments")


if __name__ == "__main__":
    main()
