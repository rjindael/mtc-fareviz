# mtc-fareviz

Interactive Bay Area transit web app for planning and financing trips (including BART, Caltrain, VTA light rail, Muni Metro, SMART, ACE, Amtrak Capitol Corridor, SF Bay Ferry and Golden Gate Ferry), using the MTC's visual style. Uses each transit operator's official GTFS feeds for schedules and fares.

## Features

- **Every system unified on the same transit map.**
- **Trip planner with real timetables.**
  - Pick stops on the map or from the lists, and drag them to reorder.
  - Choose a date, a time, and whether to depart at or arrive by it.
  - Add a return trip, and page through departures across the whole day.
  - Trips can mix systems, and transfers include walking time.
  - Local buses link stations the rail and ferry lines don't: AC Transit, Muni, VTA, SamTrans, Golden Gate Transit, County Connection, Tri Delta Transit, Wheels, Emery Go-Round, Marin Transit and SolTrans. Buses aren't drawn on the map. Their times are estimates from how often each route runs.
- **What's running now.** Tick "Only show what's running at this time" to fade every line that isn't running at the planner's date and time. A panel lists what's stopped, when it next runs, and other ways to make the trip (Owl and All Nighter buses, SamTrans ECR and so on).
- **Detailed fares.**
  - BART fares are split into base fare, distance, Transbay Tube, Daly City and San Mateo County surcharges, and SFO/OAK premiums. Surcharges a trip pays are marked on the map.
  - Other systems show their zone or route fare.
  - The Clipper transfer discount is applied between systems.
  - Rider types: adult, youth, senior, disabled (RTC), Clipper START, and children 4 and under.
- **Estimate the cost of your trip over time** to see per-trip, monthly and cumulative costs with a chart (incorporating transit fare increases).
- Dark mode!
- Works offline and on mobile
- Shareable links embedded in the URL

## Data sources

| Data | Source | Built by |
| --- | --- | --- |
| BART fares | [BART GTFS](https://www.bart.gov/schedules/developers/gtfs) fare table | `tools/build_data.py` → `data.js` |
| BART map | BART's system map PDF | `tools/build_map.py` → `map.js` |
| Schedules and fares | Official GTFS feeds from BART, Caltrain, VTA, SFMTA (Muni), SMART, SF Bay Ferry, Golden Gate Transit, Amtrak and ACE (via 511 / Mobility Database) | `tools/build_transit.py` → `transit.js` |
| Bus connections between stations | GTFS feeds from each bus operator (the ones 511 serves only with an API key come from the [Mobility Database](https://mobilitydatabase.org)'s copies) | `tools/build_transit.py` → `transit.js` |
| Positions of other systems on the map | Hand-tuned schematic layout | `tools/build_overlay.py` → `overlay.js` |

### Fare notes

- **BART:** every total is BART's official fare. The split into charges is estimated from BART's fare table (see `tools/build_data.py`). The charges always add up to the official total.
- **Clipper transfers:** up to $2.85 off the next system within two hours, scaled for discount fares.
- **Muni:** youth ride free (Free Muni for All Youth); seniors, disabled riders and Clipper START pay half.
- **Golden Gate Ferry:** fares are from Golden Gate's 2026 ferry fare card (`GGF_FARES` in `tools/build_transit.py`).
- **Capitol Corridor and ACE:** neither accepts Clipper or publishes a fare table this tool can use, so their legs show the schedule and say the fare varies.
- **Discounts:** where a feed has no rider categories, discount fares are taken as half the adult fare.
- **Buses:** fares come from each operator's feed. Muni and VTA buses share one fare with Muni Metro and VTA light rail. Marin Transit's feed doesn't say which fare is which, so its $2 local fare is used. Where a feed has no fares, the leg says to check with the operator.
- **Bus timetables:** only the stops near stations are kept, with each route's typical travel time and how often it runs through the day. Rides between stations that a train or ferry already links directly are left out, so operators whose buses only run alongside SMART or between towns without stations (WestCAT, FAST, Napa VINE, Petaluma Transit, Santa Rosa CityBus, Sonoma County Transit, SolanoExpress) add nothing yet. Feeds whose timetable has ended are still used and marked as possibly out of date; ones that ended over a year ago (Union City Transit's) are left out.

## Project layout

```
index.html        page
style.css         styles (light and dark)
app.js            map drawing, interaction, planner UI, fare breakdown, cost projection
planner.js        trip planner (RAPTOR over the timetables) and fare rules
data.js           BART fare tables           (generated)
map.js            BART map geometry          (generated)
transit.js        timetables, stations, fares (generated)
overlay.js        other systems' map layout   (generated)
layout.js         label and path tweaks made with the layout editor
sw.js             service worker (offline cache)
assets/           logos and icons
tools/            Python build scripts (standard library only, plus poppler for the map)
```

There's no build step and no runtime dependencies beyond Google Fonts (Roboto).

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` directly also works; the offline cache only runs when served over http(s).

## Updating data

```sh
python3 tools/build_data.py --refresh       # BART fares
python3 tools/build_map.py --refresh        # BART map (needs pdftocairo and pdftotext from poppler-utils)
python3 tools/build_transit.py --refresh    # all schedules and fares
python3 tools/build_overlay.py              # other systems' map layout (run after build_transit)
```

## Layout editor

Run the site locally and add `#edit` to the URL (for example `http://localhost:8000/#edit`). The editor only works on `localhost` or a `file://` page.

- **Labels:** drag any station label; its icons and hover outline move with it. Arrow keys nudge it, and Shift moves it 10 at a time.
- **Ticks:** drag a station tick or nudge it with the arrow keys. `[` and `]` rotate it, and `-` and `=` shorten or lengthen it.
- **Area names** (Marin, Sonoma and so on): drag them to move them.
- **Paths:** click a non-BART line to show its bend points.
  - Drag a handle to move it.
  - Double-click the line to add a bend.
  - Shift-click a handle to remove it.
- **Saving:** edits are kept as drafts in your browser. Click **Copy JSON** and paste the result into `layout.js` to make them permanent.

## License

mtc-fareviz is licensed under the [GNU Affero General Public License v3.0](https://github.com/rjindael/mtc-fareviz/blob/main/LICENSE.md). A copy of it has been included with mtc-fareviz.

mtc-fareviz uses the [Roboto](https://fonts.google.com/specimen/Roboto) font, a project licensed under the SIL Open Font License (OFL). The BART system map design and all transit agency logos belong to their respective agencies.

## Disclaimer

This is an independent project. It is not affiliated with or endorsed by MTC, BART or any transit agency. The map design is BART's, and logos belong to their respective transit agencies. Check fares with each operator before you travel.
