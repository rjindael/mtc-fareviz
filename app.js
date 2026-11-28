/* mtc-fareviz (MTC Fare Visualizer) by @rjindael.
 * Map (map.js + overlay.js), trip planning (planner.js + transit.js), BART fare breakdown (data.js)
 * and cost projection. */
(() => {
  "use strict";
  const DATA = window.BART_DATA, MAP = window.BART_MAP, OV = window.BART_OVERLAY, PL = window.Planner, TR = window.TRANSIT;
  const SVGNS = "http://www.w3.org/2000/svg";
  const $ = (id) => document.getElementById(id);

  // ---------- BART fare tables ----------
  const IDS = DATA.stations.map((s) => s.id);
  const IDX = Object.fromEntries(IDS.map((id, i) => [id, i]));
  const WEST = new Set(DATA.west), SAN_MATEO = new Set(DATA.sanMateo), P = DATA.params;
  const fare = (cat, o, d) => DATA.fares[cat][IDX[o]][IDX[d]];
  const miles = (o, d) => DATA.miles[IDX[o]][IDX[d]];
  const RIDERS = {
    adult: { table: "adult", label: "Adult" }, youth: { table: "youth", label: "Youth discount" },
    senior: { table: "senior", label: "Senior discount" }, disabled: { table: "senior", label: "Disabled discount" },
    start: { table: "start", label: "Clipper START discount" }, child: { table: null, label: "Child (4 and under)" },
  };

  // ---------- Systems & stations ----------
  const SYSTEM = {
    BART: { name: "BART", color: "#0099d8" },
    CT: { name: "Caltrain", color: "#c4122f", w: 15, rail: true, size: 26 },
    AMTK: { name: "Capitol Corridor", color: "#1b4f8f", w: 15, rail: true, size: 36 },
    SMART: { name: "SMART", color: "#11753e", w: 15, rail: true, size: 36 },
    VTA: { name: "VTA Light Rail", color: "#0072ce", w: 7, size: 13 },
    SFBF: { name: "SF Bay Ferry", color: "#004a8f", w: 6, dash: "18 11", size: 24, ferry: true },
    ACE: { name: "ACE", color: "#77297d", w: 15, rail: true, size: 32 },
    MUNI: { name: "Muni Metro", color: "#bf2b45", w: 6, size: 27 },
    GGF: { name: "Golden Gate Ferry", color: "#c1272d", w: 6, dash: "18 11", size: 24, ferry: true },
  };
  const OTHER = ["CT", "AMTK", "ACE", "SMART", "VTA", "MUNI", "SFBF", "GGF"];
  const LOGO = {
    BART: { src: "assets/bart-logo.svg" }, MUNI: { src: "assets/muni-logo.svg" }, CT: { src: "assets/caltrain-logo.svg", invert: true }, AMTK: { src: "assets/capitol-corridor-icon.png" },
    SMART: { src: "assets/smart-logo.svg", wide: 3.5 }, VTA: { src: "assets/vta-logo.svg" }, GGF: { src: "assets/golden-gate-logo.png" },
  };
  // Bus operators: not on the map, but trips can ride their buses between stations.
  for (const [k, o] of Object.entries(PL.busOps)) if (!SYSTEM[k]) SYSTEM[k] = { name: o.name, color: o.color, bus: true };
  const STN = PL.stations();
  const BY = Object.fromEntries(STN.map((s) => [s.id, s]));
  const CX = Object.fromEntries(OV.complexes.map((c) => [c.id, c]));
  const CX_OF = {};
  for (const c of OV.complexes) for (const m of c.members) CX_OF[m] = c.id;
  const isBart = (id) => id.startsWith("BART:");
  const ab = (id) => id.slice(5);
  const sel = (id) => CX_OF[id] || id; // what a station is called in the planner / on the map
  const members = (id) => (CX[id] ? CX[id].members : [id]);
  const bartOf = (id) => (isBart(id) ? id : CX[id]?.bart || null);
  const agencyOf = (id) => id.split(":")[0];
  const systemsOf = (id) => [...new Set(members(id).map(agencyOf))];
  const VTA_COLORS = {}, MUNI_COLORS = {};
  for (const [agency, short, , color] of TR.routes) {
    if (agency === "VTA") VTA_COLORS[short] = color;
    if (agency === "MUNI") MUNI_COLORS[short.trim()] = color.trim();
  }
  const MUNI_ORDER = ["N", "J", "L", "M", "K", "T"]; // north-west to south-east across the Market St bundle
  const MUNI_LINES = Object.keys(MUNI_COLORS).sort();
  const lineColors = (ag) => (ag === "MUNI" ? MUNI_COLORS : VTA_COLORS);
  const VTA_LINES = Object.keys(VTA_COLORS).filter((n) => / Line$/.test(n)).sort();
  const BART_SHORT = Object.fromEntries(Object.entries(MAP.stations).map(([id, s]) =>
    [id, s.label.filter((l) => !l.note).map((l) => l.t).join(" ").replace(/\/ /g, "/")]));
  const shortName = (n) => n.replace(/ Ferry (Terminal|Landing)$/, "").replace(/^San Francisco Ferry Building$/, "SF Ferry Building").replace(/ Water Shuttle Dock$| Dock$/, "");
  function NAME(id) {
    if (CX[id]) return CX[id].bart ? BART_SHORT[ab(CX[id].bart)] : CX[id].name;
    return isBart(id) ? BART_SHORT[ab(id)] : shortName(BY[id].name);
  }
  const FULLNAME = (id) => NAME(id) + (isBart(id) || CX[id] ? "" : ` (${SYSTEM[BY[id].agency].name})`);
  function posOf(id) {
    if (CX[id]) return CX[id].bart ? posOf(CX[id].bart) : CX[id].pos;
    return isBart(id) ? [MAP.stations[ab(id)].x, MAP.stations[ab(id)].y] : OV.pos[id];
  }

  // ---------- BART lines ----------
  const BUS_ICON = "M4 16c0 .88.39 1.67 1 2.22V20c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h8v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1.78c.61-.55 1-1.34 1-2.22V6c0-3.5-3.58-4-8-4s-8 .5-8 4v10zm3.5 1c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6H6V6h12v5z"; // bus symbol (Material "directions_bus")
  const PLANE = "M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"; // airport symbol (Material "flight")
  const LINE_STYLE = {
    red: { color: "#ed1c24", name: "Red Line", letter: "R", route: "Richmond – Millbrae" },
    orange: { color: "#f89c0e", name: "Orange Line", letter: "O", route: "Richmond – Berryessa/North San José" },
    yellow: { color: "#fee702", name: "Yellow Line", letter: "Y", route: "Antioch – SF Int’l Airport (SFO)", dark: true },
    green: { color: "#4dbd38", name: "Green Line", letter: "G", route: "Daly City – Berryessa/North San José" },
    blue: { color: "#039adc", name: "Blue Line", letter: "B", route: "Daly City – Dublin/Pleasanton" },
    oak: { color: "#b0bec6", name: "OAK Airport", letter: "✈", route: "Coliseum – Oakland Int’l Airport", dark: true },
  };
  const OUTLINE = { red: "#85181c", orange: "#8c591d", yellow: "#b3a815", green: "#30692e", blue: "#245a86", oak: "#7e8b93" };
  const LINE_W = 12.77;
  const segKey = (a, b) => (a < b ? a + "|" + b : b + "|" + a);
  const bartLines = {};
  for (const [line, seq] of Object.entries(DATA.lines)) for (const s of seq) (bartLines[s] ||= new Set()).add(line);

  // ---------- SVG helpers ----------
  const svg = $("map");
  const el = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };
  const txt = (parent, attrs, content) => { const t = el("text", attrs, parent); t.textContent = content; return t; };
  const fitText = (o) => (o.w ? { textLength: o.w, lengthAdjust: "spacingAndGlyphs" } : {});
  const unit = (x, y) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
  const pathD = (pts) => "M" + pts.map((p) => (+p[0]).toFixed(1) + " " + (+p[1]).toFixed(1)).join("L");
  const [VX, VY, VW, VH] = MAP.viewBox;
  const root = el("g", {}, svg);
  const legendSvg = $("legendSvg");

  // ---------- Geography ----------
  el("rect", { class: "water", x: -60000, y: -60000, width: 120000, height: 120000 }, root);
  el("path", { class: "land", "fill-rule": "evenodd", d: "M-60000 -60000H60000V60000H-60000Z M0 0V2916H3420V0Z" }, root);
  el("path", { class: "land", d: MAP.land }, root);
  const landExtra = el("g", {}, root);
  for (const w of OV.water) el("path", { class: "water", d: pathD(w) + "Z" }, root);
  for (const r of OV.rivers) el("path", { class: "river", d: pathD(r) }, root);
  for (const w of OV.land || []) el("path", { class: "land", d: pathD(w) + "Z" }, root);
  for (const w of OV.islands) el("path", { class: "land", d: pathD(w) + "Z" }, root);
  const regionEls = {};
  for (const [t, x, y] of OV.regions) regionEls[t] = txt(root, { class: "nregion", x, y, "text-anchor": "middle", "data-region": t }, t);
  for (const r of MAP.regions) regionEls[r.t] = txt(root, { class: "region" + (/^SAN JOS/.test(r.t) ? " sanjose" : ""), x: /^SAN JOS/.test(r.t) ? 2980 : r.x, y: /^SAN JOS/.test(r.t) ? 2560 : r.y, "font-size": r.size, "text-anchor": "middle", "data-region": r.t, ...fitText(r) }, r.t);
  function applyRegionOffsets() {
    const R = currentLayout().regions || {};
    for (const [t, e] of Object.entries(regionEls)) { const o = R[t]; o ? e.setAttribute("transform", `translate(${o.dx} ${o.dy})`) : e.removeAttribute("transform"); }
  }

  // ---------- Other systems' lines ----------
  const oLayer = el("g", { class: "olines" }, root);
  const oSeg = new Map(), oAdj = {};
  const vtaOrder = {};
  for (const p of TR.patterns) {
    const r = TR.routes[p.r];
    if (!((r[0] === "VTA" && / Line$/.test(r[1])) || r[0] === "MUNI")) continue;
    r[1] = r[1].trim();
    if (!vtaOrder[r[1]] || p.s.length > Object.keys(vtaOrder[r[1]]).length) vtaOrder[r[1]] = Object.fromEntries(p.s.map((i, k) => [TR.stations[i][0], k]));
  }
  const pathOverrides = (() => {
    let d = {};
    try { d = JSON.parse(localStorage.getItem("layoutDraft") || "{}"); } catch (e) {}
    return { ...((window.LAYOUT_OVERRIDES || {}).paths || {}), ...(d.paths || {}) };
  })();
  const ferryLayer = el("g", { class: "olines" }, root);
  const segG = new Map();
  for (const s of OV.segments) {
    const key = segKey(s.a, s.b);
    oSeg.set(key, s);
    (oAdj[s.a] ||= []).push(s.b); (oAdj[s.b] ||= []).push(s.a);
    if (pathOverrides[key]) setVia(s, pathOverrides[key]);
    const g = el("g", { class: `osys sys-${agencyOf(s.a)}`, "data-seg": key }, oLayer);
    segG.set(key, g);
    drawSegment(key);
  }
  drawFerries();
  function drawFerries() {
    // the same boat runs over shared water on several segments; draw each stretch once
    // so stacked dashes don't fill each other in and read as a solid line
    ferryLayer.replaceChildren();
    const drawn = { SFBF: [], GGF: [] }, DASH = [14, 9], PERIOD = DASH[0] + DASH[1];
    for (const s of OV.segments) {
      const ag = agencyOf(s.a);
      if (ag !== "SFBF" && ag !== "GGF") continue;
      for (let i = 1; i < s.pts.length; i++) {
        let p = s.pts[i - 1], q = s.pts[i];
        if (p[0] > q[0] || (p[0] === q[0] && p[1] > q[1])) [p, q] = [q, p]; // one direction per stretch keeps the dash phase stable
        const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
        if (len < 1) continue;
        const ux = dx / len, uy = dy / len, along = (r) => (r[0] - p[0]) * ux + (r[1] - p[1]) * uy, off = (r) => Math.abs((r[0] - p[0]) * uy - (r[1] - p[1]) * ux);
        const covered = [];
        for (const [a, b] of drawn[ag]) {
          if (off(a) > 2 || off(b) > 2) continue;
          const lo = Math.max(0, Math.min(along(a), along(b))), hi = Math.min(len, Math.max(along(a), along(b)));
          if (hi - lo > 0.5) covered.push([lo, hi]);
        }
        covered.sort((x, y) => x[0] - y[0]);
        const free = [];
        let t = 0;
        for (const [lo, hi] of covered) { if (lo > t) free.push([t, lo]); t = Math.max(t, hi); }
        if (t < len) free.push([t, len]);
        for (const [lo, hi] of free) {
          if (hi - lo < 2) continue;
          const a = [p[0] + ux * lo, p[1] + uy * lo], b = [p[0] + ux * hi, p[1] + uy * hi];
          const phase = ((a[0] * ux + a[1] * uy) % PERIOD + PERIOD) % PERIOD; // pieces on the same line share one dash grid
          el("path", { class: `oline osys sys-${ag}`, d: pathD([a, b]), stroke: SYSTEM[ag].color, "stroke-width": SYSTEM[ag].w, "stroke-dasharray": DASH.join(" "), "stroke-dashoffset": phase.toFixed(1), "stroke-linecap": "butt" }, ferryLayer);
        }
        drawn[ag].push([p, q]);
      }
    }
  }
  function drawSegment(key) {
    const s = oSeg.get(key), g = segG.get(key), ag = agencyOf(s.a);
    g.replaceChildren();
    if (s.hide) return; // drawn by its twin (same spot, another stop record)
    if (ag === "SFBF" || ag === "GGF") { // the visible line is drawn by drawFerries(); keep the hover/click target here
      el("path", { class: "ohit", d: pathD(s.pts), "data-sys": ag }, g);
      return;
    }
    let pts = s.pts;
    if ((ag === "SFBF" || ag === "GGF") && (oAdj[s.b] || []).length > (oAdj[s.a] || []).length) pts = pts.slice().reverse();
    if (ag === "MUNI") {
      const [a0, a1] = [pts[0], pts[pts.length - 1]], ddx = a1[0] - a0[0];
      if (ddx > 0.5 || (Math.abs(ddx) <= 0.5 && a1[1] < a0[1])) pts = pts.slice().reverse(); // west/south-bound, so offsets fall on fixed sides
      drawLine(g, ag, pts, [...s.lines].sort((x, y) => MUNI_ORDER.indexOf(y) - MUNI_ORDER.indexOf(x)), 0);
      el("path", { class: "ohit", d: pathD(s.pts), "data-sys": ag }, g);
      return;
    }
    if (ag === "VTA" && s.lines.length > 1) {
      const ord = vtaOrder[s.lines[0]] || {};
      if ((ord[s.a] ?? 0) > (ord[s.b] ?? 0)) pts = pts.slice().reverse(); // always draw in the first line's direction of travel
    }
    drawLine(g, ag, pts, s.lines, 0);
    el("path", { class: "ohit", d: pathD(s.pts), "data-sys": ag }, g);
  }
  function setVia(s, via) {
    const ag = agencyOf(s.a), r = ag === "SFBF" || ag === "GGF" ? 0 : ag === "VTA" ? 10 : 22;
    s.via = via;
    s.pts = fillet([OV.pos[s.a], ...via, OV.pos[s.b]], r);
  }
  function fillet(pts, r) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i - 1], c = pts[i], n = pts[i + 1];
      const d1 = Math.hypot(c[0] - p[0], c[1] - p[1]), d2 = Math.hypot(n[0] - c[0], n[1] - c[1]), k = Math.min(r, d1 / 2, d2 / 2);
      const st = d1 ? [c[0] + ((p[0] - c[0]) * k) / d1, c[1] + ((p[1] - c[1]) * k) / d1] : c;
      const en = d2 ? [c[0] + ((n[0] - c[0]) * k) / d2, c[1] + ((n[1] - c[1]) * k) / d2] : c;
      for (let j = 0; j <= 6; j++) { const t = j / 6; out.push([(1 - t) ** 2 * st[0] + 2 * (1 - t) * t * c[0] + t * t * en[0], (1 - t) ** 2 * st[1] + 2 * (1 - t) * t * c[1] + t * t * en[1]]); }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function drawLine(g, ag, pts, lines, extra) {
    const sys = SYSTEM[ag];
    if (ag === "VTA" || ag === "MUNI") {
      lines.forEach((line, i) => {
        const o = (i - (lines.length - 1) / 2) * (sys.w + (ag === "MUNI" ? 1.5 : 3));
        el("path", { class: "oline", d: pathD(offset(pts, o)), stroke: lineColors(ag)[line] || sys.color, "stroke-width": sys.w + extra }, g);
      });
    } else {
      el("path", { class: "oline", d: pathD(pts), stroke: sys.color, "stroke-width": sys.w + extra, "stroke-dasharray": sys.dash }, g);
      if (sys.rail) el("path", { class: "oline", d: pathD(pts), stroke: "#fff", "stroke-width": 3 + extra / 3, "stroke-dasharray": "14 10" }, g);
    }
  }
  function offset(pts, o) {
    if (!o) return pts;
    return pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [p[0] - ((b[1] - a[1]) / len) * o, p[1] + ((b[0] - a[0]) / len) * o];
    });
  }

  const conLayer = el("g", { class: "olines" }, root);
  for (const [a, b, m] of TR.walks) {
    const A = sel(TR.stations[a][0]), B = sel(TR.stations[b][0]);
    if (A === B || m > 12 || agencyOf(A) === agencyOf(B) && !A.startsWith("X:") || [A, B].some((x) => systemsOf(x).some((y) => y === "VTA" || y === "MUNI"))) continue;
    const pa = posOf(A), pb = posOf(B);
    if (!pa || !pb || Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) > 260) continue;
    el("line", { class: "walklink", x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1] }, conLayer);
  }

  // ---------- BART (traced from BART's map) ----------
  const lineLayer = el("g", { class: "lines" }, root);
  const lineEls = {};
  for (const name of ["green", "red", "yellow", "blue", "oak", "orange"]) {
    if (MAP.lines[name]) lineEls[name] = el("path", { class: "line", d: MAP.lines[name], stroke: LINE_STYLE[name].color, "stroke-width": LINE_W }, lineLayer);
  }
  // With Muni on, BART inside San Francisco becomes one wide line, as on Muni's own map.
  {
    const SF = "M150 1080H1060V1130H1290V1320H1060V1835H150Z"; // San Francisco and the Transbay Tube
    const defs = el("defs", {}, svg);
    el("path", { d: SF }, el("clipPath", { id: "sfClip" }, defs));
    const m = el("mask", { id: "noSF", maskUnits: "userSpaceOnUse", x: -9000, y: -9000, width: 22000, height: 22000 }, defs);
    el("rect", { x: -9000, y: -9000, width: 22000, height: 22000, fill: "white" } /* "white", not "#fff": dark mode recolours #fff rects */, m);
    el("path", { d: SF, fill: "#000" }, m);
    const md = el("mask", { id: "noSFdecor", maskUnits: "userSpaceOnUse", x: -9000, y: -9000, width: 22000, height: 22000 }, defs);
    el("rect", { x: -9000, y: -9000, width: 22000, height: 22000, fill: "white" } /* "white", not "#fff": dark mode recolours #fff rects */, md);
    el("path", { d: SF.replace("V1835H150Z", "V1795H150Z"), fill: "#000" }, md); // stops short of Daly City's terminal badge
    const big = el("g", { class: "bigbart" }, root);
    // BART's four SF lines as one striped band, labelled with the BART logo.
    const guide = el("path", { d: "M1225 1176L1100 1176Q1086 1176 1076 1186L840 1422Q814 1448 814 1484L814 1785", fill: "none" }, big);
    const len = guide.getTotalLength(), pts = [];
    for (let d = 0; d <= len; d += 3) { const p = guide.getPointAtLength(d); pts.push([p.x, p.y]); }
    guide.remove();
    const order = ["green", "blue", "yellow", "red"], lanes = {};
    order.forEach((l, i) => { lanes[l] = offset(pts, (i - 1.5) * 6.5); el("path", { d: pathD(lanes[l]), fill: "none", stroke: LINE_STYLE[l].color, "stroke-width": 6.8 }, big); });
    // At each end the band fans back out into the real lines, meeting each one where it leaves the hidden area.
    // Where a line leaves the hidden area: the point, and the line's own direction heading out.
    const exitOf = (name, test, outward) => {
      const p = lineEls[name]; if (!p) return null;
      const L = p.getTotalLength(); let best = null;
      for (let d = 0; d <= L; d += 2) { const q = p.getPointAtLength(d); if (test(q) && (!best || test.rank(q) < test.rank(best))) best = { x: q.x, y: q.y, d }; }
      if (!best) return null;
      const a = p.getPointAtLength(Math.max(0, best.d - 4)), b = p.getPointAtLength(Math.min(L, best.d + 4));
      const sign = outward(b) > outward(a) ? 1 : -1; // which way along the path leads out of the hidden area
      const u = unit((b.x - a.x) * sign, (b.y - a.y) * sign);
      const tail = []; // a short run along the real line, so the join sits on top of it
      for (let s = 2; s <= 16; s += 2) { const q = p.getPointAtLength(Math.min(L, Math.max(0, best.d + sign * s))); tail.push([q.x, q.y]); }
      return { x: best.x, y: best.y, u, tail };
    };
    const east = Object.assign((q) => q.x >= 1290 && q.x < 1320 && q.y > 1100 && q.y < 1320, { rank: (q) => q.x });
    const south = Object.assign((q) => q.y >= 1835 && q.y < 1940 && q.x > 700 && q.x < 1000, { rank: (q) => q.y });
    // Green ends at Daly City just inside the hidden area, so aim it at the end of its terminal stub instead.
    const stub = Object.assign((q) => q.x > 700 && q.x < 1000 && q.y > 1750 && q.y < 1835, { rank: (q) => -(q.x + q.y) });
    for (const l of order) {
      const lane = lanes[l];
      const ends = [[lane[0], [1, 0], exitOf(l, east, (q) => q.x)], [lane[lane.length - 1], [0, 1], exitOf(l, south, (q) => q.y) || exitOf(l, stub, (q) => q.x + q.y)]];
      for (const [s0, d0, e] of ends) {
        if (!e) continue;
        // One smooth shape from the band's stripe to the full line, widening as it goes.
        const k = Math.max(20, Math.hypot(e.x - s0[0], e.y - s0[1]) * 0.45);
        const c1 = [s0[0] + d0[0] * k, s0[1] + d0[1] * k], c2 = [e.x - e.u[0] * k, e.y - e.u[1] * k], N = 40;
        const at = (t) => [0, 1].map((j) => (1 - t) ** 3 * s0[j] + 3 * (1 - t) ** 2 * t * c1[j] + 3 * (1 - t) * t * t * c2[j] + t ** 3 * [e.x, e.y][j]);
        const spine = [], widths = [];
        for (const back of [8, 4]) { spine.push([s0[0] - d0[0] * back, s0[1] - d0[1] * back]); widths.push(6.8); } // overlap the band, no hairline seam
        for (let n = 0; n <= N; n++) { const t = n / N; spine.push(at(t)); widths.push(6.8 + (LINE_W - 6.8) * t * t * (3 - 2 * t)); }
        for (const q of e.tail) { spine.push(q); widths.push(LINE_W); }
        const left = [], right = [];
        spine.forEach((p, n) => {
          const a = spine[Math.max(0, n - 1)], b = spine[Math.min(spine.length - 1, n + 1)], [ux, uy] = unit(b[0] - a[0], b[1] - a[1]), h = widths[n] / 2;
          left.push([p[0] - uy * h, p[1] + ux * h]); right.push([p[0] + uy * h, p[1] - ux * h]);
        });
        el("path", { d: pathD([...left, ...right.reverse()]) + "Z", fill: LINE_STYLE[l].color }, big);
      }
    }
    for (const [x, y] of [[814, 1570], [1190, 1176]]) {
      el("rect", { x: x - 19, y: y - 14, width: 38, height: 28, rx: 3, fill: "#fff", stroke: "#231f20", "stroke-width": 1.5 }, big);
      el("image", { href: LOGO.BART.src, x: x - 16, y: y - 11, width: 32, height: 22 }, big);
    }
  }
  const routeLayer = el("g", {}, root);
  const linkLayer = el("g", {}, root); // transfer pills, above every line, beneath station symbols
  const hoverUnder = el("g", {}, root);
  const decorLayer = el("g", { class: "decor" }, root);
  const stationDecor = {};
  // what each piece of the printed map belongs to, so a selection can fade the rest
  const decorInfo = [], terminusRows = [];
  const lineOfColor = (hex) => {
    if (!hex || hex === "#ffffff") return null;
    const rgb = (h) => h.slice(1).match(/\w\w/g).map((x) => parseInt(x, 16)), c = rgb(hex);
    for (const [l, st] of Object.entries(LINE_STYLE)) for (const ref of [st.color, OUTLINE[l]]) if (rgb(ref).every((v, k) => Math.abs(v - c[k]) < 14)) return l;
    return null;
  };
  for (const item of MAP.decor) {
    const a = { d: item.d, fill: item.f || "none", "stroke-dasharray": item.dash };
    if (item.s) { a.stroke = item.s; a["stroke-width"] = item.w; }
    if (item.k === "tick") a.class = "tick";
    const e = el("path", a, decorLayer);
    if (item.st) (stationDecor[item.st] ||= []).push(e);
    const bb = item.f === "#ffffff" && !item.s ? e.getBBox() : null;
    if (bb && bb.width > 120 && bb.height > 100) { e.setAttribute("class", "land"); landExtra.appendChild(e); continue; } // real land, not transfer symbols
    decorInfo.push({ e, st: item.st, line: lineOfColor(item.f) || lineOfColor(item.s) });
  }
  for (const c of MAP.callouts) decorInfo.push({ e: txt(decorLayer, { class: "callout" + (c.bold ? " b" : ""), x: c.x, y: c.y, "font-size": c.size, "text-anchor": "middle", fill: c.white ? "#fff" : "#231f20", ...fitText(c) }, c.t) });

  const oMarkLayer = el("g", {}, root);
  const heatLayer = el("g", {}, root);
  const stationLayer = el("g", {}, root);
  const oStationLayer = el("g", {}, root);
  const hoverOver = el("g", {}, root);
  const pinLayer = el("g", { class: "pins" }, root); // trip stop markers (A, B, ...) above everything else
  drawLegend();

  // ---------- Stations ----------
  const stationEls = {}; // keyed by the id used for planning (BART id or complex id or station id)
  const obstacles = [];
  for (const code of IDS) {
    const s = MAP.stations[code], id = sel("BART:" + code);
    const g = el("g", { class: "station", "data-id": id, tabindex: 0, role: "button", "aria-label": NAME(id) }, stationLayer);
    let x0 = s.x, y0 = s.y, x1 = s.x, y1 = s.y;
    for (const l of s.label) {
      const lx = l.a === "middle" ? l.x - l.w / 2 : l.a === "end" ? l.x - l.w : l.x;
      x0 = Math.min(x0, lx); x1 = Math.max(x1, lx + l.w); y0 = Math.min(y0, l.y0); y1 = Math.max(y1, l.y0 + l.h);
      obstacles.push([lx - 6, l.y0 - 4, lx + l.w + 6, l.y0 + l.h + 4]);
    }
    el("rect", { class: "hit", x: x0 - 10, y: y0 - 6, width: x1 - x0 + 20, height: y1 - y0 + 12, rx: 12 }, g);
    el("circle", { class: "hit", cx: s.x, cy: s.y, r: 34 }, g);
    const labels = s.label.map((l) => txt(g, { class: "label" + (l.bold ? " bold" : "") + (l.note ? " note" : ""), x: l.x, y: l.y, "font-size": l.size, "text-anchor": l.a, ...fitText(l) }, l.t));
    stationEls[id] = { g, x: s.x, y: s.y, labels, bart: code };
  }
  const decorEls = [...decorLayer.children];
  for (const code of ["DELN", "PLZA", "NBRK", "DBRK", "ASHB"]) {
    const S = MAP.stations[code], st = stationEls[sel("BART:" + code)], tick = (stationDecor[code] || []).find((e) => e.classList.contains("tick"));
    if (!st || !tick) continue;
    const n = tick.getAttribute("d").match(/-?[\d.]+/g).map(Number);
    let v = unit(n[2] - n[0], n[3] - n[1]);
    if (v[0] < 0) v = [-v[0], -v[1]];
    const half = Math.hypot(n[2] - n[0], n[3] - n[1]) / 2;
    tick.setAttribute("d", `M${S.x - v[0] * (half - 16)} ${S.y - v[1] * (half - 16)}L${S.x + v[0] * (half + 16)} ${S.y + v[1] * (half + 16)}`);
    const l = S.label[0], t = st.labels[0], oldX = l.a === "end" ? l.x - l.w : l.a === "middle" ? l.x - l.w / 2 : l.x;
    const nx = S.x + v[0] * (half + 26), ny = S.y + v[1] * (half + 26) + l.size * 0.35;
    t.setAttribute("x", nx); t.setAttribute("y", ny); t.setAttribute("text-anchor", "start");
    const icons = decorEls.filter((e) => {
      if (e.classList.contains("tick") || e.tagName !== "path") return false;
      const b = e.getBBox();
      return b.width < 60 && b.x + b.width <= oldX + 4 && b.x >= oldX - 110 && b.y < l.y0 + l.h && b.y + b.height > l.y0;
    });
    if (icons.length) {
      const minX = Math.min(...icons.map((e) => e.getBBox().x));
      const dx = nx + l.w + 14 - minX, dy = ny - l.size * 0.35 - (l.y0 + l.h / 2);
      icons.forEach((e) => e.setAttribute("transform", `translate(${dx} ${dy})`));
    }
    const hit = st.g.querySelector("rect.hit");
    hit.setAttribute("x", S.x - 20); hit.setAttribute("width", nx - S.x + l.w + 80);
    hit.setAttribute("y", Math.min(S.y, ny - l.size) - 10); hit.setAttribute("height", Math.abs(ny - S.y) + l.size + 20);
  }

  (function () {
    const S = MAP.stations.RICH, st = stationEls[sel("BART:RICH")], l = S.label[0];
    if (!st) return;
    const oldX = l.a === "end" ? l.x - l.w : l.a === "middle" ? l.x - l.w / 2 : l.x;
    const icons = decorEls.filter((e) => {
      if (e.tagName !== "path" || e.classList.contains("tick")) return false;
      const b = e.getBBox();
      return b.width < 60 && b.x + b.width <= oldX + 4 && b.x >= oldX - 110 && b.y < l.y0 + l.h && b.y + b.height > l.y0;
    });
    const minX = icons.length ? Math.min(...icons.map((e) => e.getBBox().x)) : oldX;
    const iconsW = oldX - minX;
    const nx = S.x + 52 + iconsW; // icons first, then the name
    st.labels[0].setAttribute("x", nx); st.labels[0].setAttribute("text-anchor", "start");
    icons.forEach((e) => e.setAttribute("transform", `translate(${S.x + 44 - minX} 0)`));
    const hit = st.g.querySelector("rect.hit");
    hit.setAttribute("x", S.x - 30); hit.setAttribute("width", nx - S.x + l.w + 40);
  })();

  // Muni mode: BART's own SF labels give way to compact ones beside the merged BART line.
  {
    const g = el("g", { class: "muni-bart-labels" }, oStationLayer);
    const SFB = { EMBR: "Embarcadero", MONT: "Montgomery", POWL: "Powell", CIVC: "Civic Center", "16TH": "16th St/Mission", "24TH": "24th St/Mission", GLEN: "Glen Park", BALB: "Balboa Park" };
    for (const [code, name] of Object.entries(SFB)) {
      const st = stationEls[sel("BART:" + code)], S = MAP.stations[code];
      if (st) st.labels.forEach((t) => t.classList.add("sfbart-label"));
      if (["16TH", "24TH", "GLEN", "BALB"].includes(code)) txt(g, { x: 814 + 40, y: S.y + 10, "font-size": 30, "font-weight": 700 }, name);
      else { const x = S.x - 52, y = S.y - 52; txt(g, { x, y, "font-size": 26, "font-weight": 700, "text-anchor": "end", transform: `rotate(45 ${x} ${y})` }, name); }
    }
    { // Van Ness gets the same angled label as its Market Street neighbours
      const p = OV.pos["MUNI:van-ness"];
      if (p) { const x = p[0] - 26, y = p[1] - 26; txt(g, { x, y, "font-size": 26, "font-weight": 700, "text-anchor": "end", transform: `rotate(45 ${x} ${y})` }, "Van Ness"); }
    }
  }

  (stationDecor.MLPT || []).filter((e) => e.classList.contains("tick")).forEach((e) => e.setAttribute("visibility", "hidden"));

  const pillsOf = {}; // complex id -> its transfer pills, for highlighting in the Muni view
  for (const c of OV.complexes) for (const m of c.members) {
    if (m === c.bart || !OV.pos[m]) continue;
    let a = posOf(c.id);
    let b = OV.pos[m];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 4 || m === "MUNI:union-square-market-st") continue;
    if (["BART:RICH", "BART:MLBR"].includes(c.bart)) { const u = unit(a[0] - b[0], a[1] - b[1]); a = [a[0] + u[0] * 22, a[1] + u[1] * 22]; }
    const g = el("g", { class: `osys sys-${agencyOf(m)}` }, linkLayer);
    const [ow, iw] = agencyOf(m) === "MUNI" ? [18, 11] : [30, 22];
    if (agencyOf(m) === "MUNI") { // reach across the whole bundle of Muni lines on the far side
      const n = Math.max(1, ...OV.segments.filter((g) => g.a === m || g.b === m).map((g) => g.lines.length));
      const u = unit(b[0] - a[0], b[1] - a[1]), ext = Math.max(0, (n * (SYSTEM.MUNI.w + 1.5)) / 2 + 3 - ow / 2);
      b = [b[0] + u[0] * ext, b[1] + u[1] * ext];
    }
    (pillsOf[c.id] ||= []).push([a, b, ow, iw]);
    el("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: "#4f585e", "stroke-width": ow, "stroke-linecap": "round" }, g);
    el("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: "#fff", "stroke-width": iw, "stroke-linecap": "round" }, g);
  }

  const linePts = [];
  for (const s of OV.segments) for (let i = 1; i < s.pts.length; i++) {
    const [p, q] = [s.pts[i - 1], s.pts[i]], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 8));
    for (let k = 0; k < n; k++) linePts.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  function bartLinePts() {
    for (const path of Object.values(lineEls)) {
      const len = path.getTotalLength();
      for (let d = 0; d <= len; d += 10) { const p = path.getPointAtLength(d); linePts.push([p.x, p.y]); }
    }
  }

  const placed = [], FOLDED = new Set(OV.folded || []);
  for (const st of STN) {
    if (isBart(st.id) || !OV.pos[st.id]) continue;
    const id = sel(st.id);
    if (stationEls[id]) continue;
    const [x, y] = posOf(id), syss = systemsOf(id).filter((a) => a !== "BART");
    const single = syss.length === 1 ? syss[0] : null;
    const g = el("g", { class: "ostation" + (single ? ` osys sys-${single}` : ""), "data-id": id, tabindex: 0, role: "button", "aria-label": FULLNAME(id) }, oStationLayer);
    stationEls[id] = { g, x, y, labels: [], syss, other: true };
    if (FOLDED.has(id)) continue; // an extra record on top of a regular stop: that stop draws the marker
    el("circle", { class: "hit", cx: x, cy: y, r: 22 }, g);
    placed.push(id);
  }
  function placeOtherLabels() {
    placed.sort((a, b) => (CX[a] ? 1 : 0) - (CX[b] ? 1 : 0) || SYSTEM[stationEls[b].syss[0]].size - SYSTEM[stationEls[a].syss[0]].size);
    for (const id of placed) {
      const s = stationEls[id], syss = s.syss, sys = SYSTEM[syss[0]];
      const size = CX[id] ? (syss.includes("VTA") ? 24 : Math.max(28, sys.size)) : sys.size, name = MUNI_SHORT[id] || NAME(id), w = name.length * size * (CX[id] ? 0.62 : 0.55), h = size;
      const nb = members(id).flatMap((m) => (oAdj[m] || []).map((n) => posOf(sel(n)))).filter(Boolean);
      let dx = 1, dy = 0;
      const near = [];
      for (const m of members(id)) for (const sg of OV.segments) {
        if (sg.a === m) near.push(alongFrom(sg.pts, 12));
        else if (sg.b === m) near.push(alongFrom(sg.pts.slice().reverse(), 12));
      }
      if (near.length) {
        const u = unit(near[0][0] - s.x, near[0][1] - s.y);
        const v = near.length > 1 ? unit(near[1][0] - s.x, near[1][1] - s.y) : [-u[0], -u[1]];
        if (Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.2) [dx, dy] = unit(u[0] + v[0], u[1] + v[1]); // corner: along the bisector
        else [dx, dy] = unit(-(v[1] - u[1]), v[0] - u[0]); // straight: perpendicular to the line
        if (dx < -0.01 || (Math.abs(dx) <= 0.01 && dy > 0)) { dx = -dx; dy = -dy; } // try right/up first
      }
      const half = (sys.w || 8) / 2, gap = half + (sys.ferry ? 14 : 26);
      const cands = [];
      const RIGHT_ONLY = new Set(["X:sf-ferry-building"]); // labels that must sit to the right of their station
      for (const sgn of [1, -1]) for (const k of [1, 1.6, 2.3, 3.2]) {
        const nx = dx * sgn, ny = dy * sgn, ax = s.x + nx * gap * k, ay = s.y + ny * gap * k;
        const anchor = nx > 0.35 ? "start" : nx < -0.35 ? "end" : "middle";
        cands.push({ x: ax, y: ay + (anchor === "middle" ? (ny > 0 ? h * 0.8 : -h * 0.1) : h * 0.35), a: anchor, nx, ny, k });
      }
      if (CX[id] || sys.ferry) for (const k of [0.8, 1.4, 2.4]) { // transfer stations and ferry terminals: also try plain left/right/above/below
        const g = 22 * k;
        cands.push({ x: s.x + g, y: s.y + h * 0.35, a: "start", nx: 1, ny: 0, k }, { x: s.x - g, y: s.y + h * 0.35, a: "end", nx: -1, ny: 0, k },
          { x: s.x, y: s.y - g, a: "middle", nx: 0, ny: -1, k }, { x: s.x, y: s.y + g + h * 0.7, a: "middle", nx: 0, ny: 1, k },
          { x: s.x - g * 0.7, y: s.y - g * 0.7, a: "end", nx: -0.7, ny: -0.7, k }, { x: s.x + g * 0.7, y: s.y - g * 0.7, a: "start", nx: 0.7, ny: -0.7, k },
          { x: s.x - g * 0.7, y: s.y + g * 0.7 + h * 0.7, a: "end", nx: -0.7, ny: 0.7, k }, { x: s.x + g * 0.7, y: s.y + g * 0.7 + h * 0.7, a: "start", nx: 0.7, ny: 0.7, k });
      }
      const ROWS = { 2448: true, 2322: true, 2473: false, 2620: false }; // VTA rows: angled labels up (true) or down
      if (syss[0] === "VTA" && Math.abs(dy) > 0.9 && !CX[id] && s.y in ROWS) {
        const top = ROWS[s.y], off = sys.w / 2 + 16, lx = s.x + (top ? 3 : -3), ly = s.y + (top ? -off : off + 9);
        if (VTA_XFER.has(id)) el("circle", { class: "cxmark", cx: s.x, cy: s.y, r: 13 }, s.g);
        else s.tick = el("line", { class: "otick", x1: s.x, y1: s.y - (sys.w / 2 + 9), x2: s.x, y2: s.y + (sys.w / 2 + 9) }, s.g);
        s.labels.push(txt(s.g, { class: "olabel has-VTA" + (VTA_XFER.has(id) ? " bold" : ""), x: lx, y: ly, "font-size": size, "text-anchor": top ? "start" : "end", transform: `rotate(-45 ${lx} ${ly})` }, name));
        const L = name.length * size * 0.55 * 0.71; // angled label's footprint
        obstacles.push(top ? [lx - 4, ly - L - 4, lx + L + 4, ly + 4] : [lx - L - 4, ly - 4, lx + 4, ly + L + 4]);
        continue;
      }
      if (syss[0] === "MUNI" && !CX[id] && !MUNI_MAJOR.has(id) && !LABEL_SIDE[id]) {
        // Minor Muni stops (named on hover): the same rule everywhere, like Muni's map.
        const nx = Math.abs(dx) < 0.3 ? 0 : Math.sign(dx), ny = Math.abs(dy) < 0.3 ? 0 : Math.sign(dy);
        const kind = nx === 0 ? "horizontal" : ny === 0 ? "vertical" : "diagonal";
        const lab = (attrs) => txt(s.g, { class: "olabel minor-stop", "font-size": size, ...attrs }, name);
        if (kind === "horizontal") { const lx = s.x + 2, ly = s.y - 12; s.labels.push(lab({ x: lx, y: ly, "text-anchor": "start", transform: `rotate(-45 ${lx} ${ly})` })); }
        else if (kind === "vertical") s.labels.push(lab({ x: s.x + 14, y: s.y + size * 0.35, "text-anchor": "start" }));
        else s.labels.push(lab({ x: s.x - 12, y: s.y - 8, "text-anchor": "end" }));
        const mg = el("g", { class: "muni-stop" }, s.g);
        el("circle", { cx: s.x, cy: s.y, r: 4.5, fill: "#fff", stroke: "#231f20", "stroke-width": 2.2 }, mg);
        s.tick = mg;
        continue;
      }
      const side = RIGHT_ONLY.has(id) ? "right" : LABEL_SIDE[id];
      if (side) {
        cands.length = 0;
        const dir = side === "right" ? 1 : -1;
        if (side === "top") for (const k of [1, 1.6]) cands.push({ x: s.x, y: s.y - (half + 14) * k, a: "middle", nx: 0, ny: -1, k });
        else if (side === "below-right") cands.push({ x: s.x + 16, y: s.y + 34, a: "start", nx: 0.7, ny: 0.7, k: 1 });
        else for (const k of [1, 1.5, 2]) cands.push({ x: s.x + dir * gap * k, y: s.y + h * 0.35, a: dir > 0 ? "start" : "end", nx: dir, ny: 0, k });
      }
      let best = null;
      for (const c of cands) {
        const bx = c.a === "start" ? c.x : c.a === "end" ? c.x - w : c.x - w / 2, box = [bx, c.y - h * 0.8, bx + w, c.y + h * 0.22];
        let cost = (c.k - 1) * 400;
        for (const o of obstacles) cost += overlap(box, o) * 20; // text on text is worse than text over a faint line
        for (const p of linePts) if (p[0] > box[0] - 12 && p[0] < box[2] + 12 && p[1] > box[1] - 12 && p[1] < box[3] + 12) cost += 2500;
        if (!best || cost < best.cost) best = { ...c, cost, box };
      }
      obstacles.push(best.box);
      if (CX[id] || VTA_XFER.has(id)) {
        // Where parallel lines (say Capitol Corridor and ACE) pass a shared station, centre the usual circle between them.
        const near = [];
        for (const m of members(id)) for (const sg of OV.segments) {
          if (sg.a !== m && sg.b !== m) continue;
          let best = null, bd = Infinity;
          const track = sg.pts.length > 2 ? sg.pts.slice(1, -1) : sg.pts; // the ends are the station point itself
          for (const p of track) { const d = Math.hypot(p[0] - s.x, p[1] - s.y); if (d < bd) { bd = d; best = p; } }
          const ag = agencyOf(m);
          if (!best || bd >= 30 || ["VTA", "MUNI"].includes(ag) || SYSTEM[ag].ferry) continue; // only side-by-side rail lines
          const prev = near.find((n) => n[2] === ag);
          if (!prev) near.push([best, SYSTEM[ag].w || 8, ag, bd]); else if (bd < prev[3]) prev.splice(0, 4, best, SYSTEM[ag].w || 8, ag, bd);
        }
        let cx = s.x, cy = s.y, r = 15;
        if (near.length > 1) {
          cx = near.reduce((t, [p]) => t + p[0], 0) / near.length; cy = near.reduce((t, [p]) => t + p[1], 0) / near.length;
          if (Math.max(...near.map(([p]) => Math.hypot(p[0] - cx, p[1] - cy))) > 15) { cx = s.x; cy = s.y; } // too far apart: leave it where it was
        }
        el("circle", { class: "cxmark", cx, cy, r }, s.g);
        if (best.a === "end") best.x = Math.min(best.x, cx - r - 8); else if (best.a === "start") best.x = Math.max(best.x, cx + r + 8); // keep the name off a wider circle
      } else if (syss[0] === "MUNI") {
        const n = Math.max(1, ...OV.segments.filter((g) => g.a === id || g.b === id).map((g) => g.lines.length));
        const mg = el("g", { class: "muni-stop" }, s.g);
        // Where the bundle runs straight through, a bar across it; where lines split (Van Ness, West Portal), a ring.
        const dirs = OV.segments.filter((g) => (g.a === id || g.b === id) && g.pts.length > 1).map((g) => {
          const q = g.a === id ? g.pts[1] : g.pts[g.pts.length - 2]; return unit(q[0] - s.x, q[1] - s.y);
        });
        const straight = dirs.every((u) => dirs.every((v) => Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.2));
        if (n > 1 && !straight) el("circle", { cx: s.x, cy: s.y, r: (n * (sys.w + 1.5)) / 2 + 4, fill: "#fff", stroke: "#231f20", "stroke-width": 3 }, mg);
        else if (n > 1) {
          const L = (n * (sys.w + 1.5)) / 2 + 2;
          for (const [c, w] of [["#231f20", 12], ["#fff", 7]]) el("line", { x1: s.x - dx * L, y1: s.y - dy * L, x2: s.x + dx * L, y2: s.y + dy * L, stroke: c, "stroke-width": w, "stroke-linecap": "round" }, mg);
        } else el("circle", { cx: s.x, cy: s.y, r: 4.5, fill: "#fff", stroke: "#231f20", "stroke-width": 2.2 }, mg);
        s.tick = mg;
      } else {
        const len = half + 9; // centred across the line, the same length on both sides
        s.tick = el("line", { class: "otick", x1: s.x - best.nx * len, y1: s.y - best.ny * len, x2: s.x + best.nx * len, y2: s.y + best.ny * len }, s.g);
      }
      const minor = syss[0] === "MUNI" && !CX[id] && !MUNI_MAJOR.has(id);
      s.labels.push(txt(s.g, { class: "olabel " + (minor ? "minor-stop" : syss.map((a) => "has-" + a).join(" ")) + (CX[id] ? " bold" : ""), x: best.x, y: best.y, "font-size": size, "text-anchor": best.a }, name));
      { // replace the estimated label box with the measured one
        const tw = textWidth(name, size, CX[id]), x0 = best.a === "start" ? best.x : best.a === "end" ? best.x - tw : best.x - tw / 2;
        best.box = [x0, best.box[1], x0 + tw, best.box[3]];
        obstacles[obstacles.length - 1] = best.box;
      }
      const aside = LABEL_ASIDE[NAME(id)];
      if (aside) {
        s.labels.push(txt(s.g, { class: "olabel aside " + syss.map((a) => "has-" + a).join(" "), x: best.x, y: best.y + size * 0.85, "font-size": Math.round(size * 0.62), "text-anchor": best.a }, aside));
        obstacles.push([best.box[0], best.box[3], best.box[2], best.box[3] + size * 0.75]);
      }
      if (members(id).some((m) => OV.parking.includes(m)) && MAP.keyIcons.parking) {
        const ic = MAP.keyIcons.parking, sc = size / 44, iw = 40 * sc;
        const tw = textWidth(name, size, CX[id]);
        const tx0 = best.a === "start" ? best.x : best.a === "end" ? best.x - tw : best.x - tw / 2;
        const spots = [tx0 + tw + 6, tx0 - 8 - iw].map((ix) => {
          const b = [ix - 2, best.y - size * 0.8, ix + iw, best.y + 2];
          let c = 0;
          for (const o of obstacles) c += overlap(b, o);
          for (const p of linePts) if (p[0] > b[0] - 4 && p[0] < b[2] + 4 && p[1] > b[1] - 4 && p[1] < b[3] + 4) c += 500;
          return { ix, c };
        }).sort((u, v) => u.c - v.c);
        if (spots[0].c <= 200) {
          const ix = spots[0].ix;
          const pg = el("g", { class: "olabel " + syss.map((a) => "has-" + a).join(" "), transform: `translate(${ix} ${best.y - size * 0.8}) scale(${sc}) translate(${-ic.ox} ${-ic.oy})` }, s.g);
          for (const q of ic.parts) el("path", { d: q.d, fill: q.f || "none", ...(q.s ? { stroke: q.s, "stroke-width": q.w } : {}) }, pg);
          obstacles.push([ix - 2, best.y - size * 0.8, ix + iw, best.y + 2]);
        }
      }
      el("rect", { class: "hit", x: best.box[0] - 6, y: best.box[1] - 4, width: best.box[2] - best.box[0] + 12, height: best.box[3] - best.box[1] + 8 }, s.g);
    }
  }
  const MUNI_MAJOR = new Set(["church", "castro", "forest-hill", "west-portal", "union-square-market-st", "chinatown-rose-pak",
    "yerba-buena-moscone", "judah-la-playa-ocean-beach", "wawona-46th-ave-sf-zoo", "bayshore-blvd-sunnydale-ave",
    "ucsf-chase-center-16th-st", "the-embarcadero-folsom-st"].map((n) => "MUNI:" + n));
  // The short names Muni's own map uses for the ends of the lines.
  const MUNI_SHORT = { "MUNI:judah-la-playa-ocean-beach": "Ocean Beach", "MUNI:wawona-46th-ave-sf-zoo": "SF Zoo", "MUNI:bayshore-blvd-sunnydale-ave": "Sunnydale",
    "MUNI:the-embarcadero-folsom-st": "Folsom", "MUNI:ucsf-chase-center-16th-st": "UCSF/Chase Center", "MUNI:chinatown-rose-pak": "Chinatown–Rose Pak" };
  const LABEL_ASIDE = { "4th & King": "San Francisco" };
  const LABEL_SIDE = {
    "X:4th-&-king": "right", "MUNI:van-ness": "left", "MUNI:judah-la-playa-ocean-beach": "top", "MUNI:wawona-46th-ave-sf-zoo": "top", "MUNI:church": "left", "MUNI:castro": "left", "MUNI:forest-hill": "left", "MUNI:west-portal": "below-right", "MUNI:bayshore-blvd-sunnydale-ave": "right",
    "MUNI:the-embarcadero-folsom-st": "right", "MUNI:chinatown-rose-pak": "left", "MUNI:yerba-buena-moscone": "right",
    "GGF:angel-island-ferry-landing": "top", "CT:san-francisco": "left", "VTA:santa-clara": "right",
    ...Object.fromEntries(["marin-civic-center", "novato-hamilton", "novato-downtown", "novato-san-marin", "petaluma-downtown",
      "petaluma-north", "cotati", "rohnert-park", "santa-rosa-downtown", "santa-rosa-north", "sonoma-county-airport", "windsor"]
      .map((n) => ["SMART:" + n, "left"])),
  };
  const VTA_XFER = new Set(["VTA:mountain-view", "VTA:great-america", "VTA:milpitas", "VTA:diridon", "VTA:tamien"]);
  function alongFrom(pts, dist) {
    let left = dist;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (d >= left) { const t = left / d; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; }
      left -= d;
    }
    return pts[pts.length - 1];
  }
  const measureCtx = document.createElement("canvas").getContext("2d");
  const textWidth = (t, size, bold) => { measureCtx.font = `${bold ? 700 : 400} ${size}px Roboto, Arial, sans-serif`; return measureCtx.measureText(t).width; };
  const overlap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

  // ---------- BART line sampling (draw rides station to station) ----------
  const samples = {};
  function sampleLines() {
    for (const [name, path] of Object.entries(lineEls)) {
      const len = path.getTotalLength(), pts = [];
      for (let d = 0; d <= len; d += 3) { const p = path.getPointAtLength(d); pts.push([p.x, p.y]); }
      samples[name] = { pts, at: {} };
      for (const code of IDS) {
        if (!bartLines[code]?.has(name)) continue;
        let best = -1, bd = Infinity;
        const S = MAP.stations[code];
        pts.forEach((p, i) => { const d = Math.hypot(p[0] - S.x, p[1] - S.y); if (d < bd) { bd = d; best = i; } });
        if (bd < 120) samples[name].at[code] = best;
      }
    }
  }
  function drawFareMarks() {
    const oak = fare("adult", "12TH", "OAKL") - fare("adult", "12TH", "COLS");
    const marks = [
      ["WOAK", "EMBR", "Transbay", P.transbay, "transbay"], ["BALB", "DALY", "Daly City", P.dalyCity, "dalyCity"],
      ["DALY", "COLM", "San Mateo Co.", P.sanMateo, "sanMateo"], ["SBRN", "SFIA", "SFO", P.sfo, "sfo"], ["SFIA", "MLBR", "SFO", P.sfo, "sfo"],
      ["COLS", "OAKL", "OAK", oak, "oak"],
    ];
    const g = el("g", { class: "fare-marks" }, decorLayer);
    for (const [a, b, name, cents, key] of marks) {
      const lines = Object.keys(samples).filter((n) => samples[n].at[a] !== undefined && samples[n].at[b] !== undefined);
      if (!lines.length) continue;
      const s = samples[lines[0]], i = Math.round((s.at[a] + s.at[b]) / 2);
      const p = s.pts[i], q = s.pts[Math.min(s.pts.length - 1, i + 3)], r = s.pts[Math.max(0, i - 3)];
      const [dx, dy] = unit(q[0] - r[0], q[1] - r[1]), nx = -dy, ny = dx;
      const cs = lines.map((n) => samples[n].pts[Math.round((samples[n].at[a] + samples[n].at[b]) / 2)]);
      const cx = cs.reduce((t, c) => t + c[0], 0) / cs.length, cy = cs.reduce((t, c) => t + c[1], 0) / cs.length;
      const half = lines.length * 8 + 16;
      const mg = el("g", { class: "fare-mark-g", "data-charge": key }, g);
      el("line", { class: "fare-mark", x1: cx - nx * half, y1: cy - ny * half, x2: cx + nx * half, y2: cy + ny * half }, mg);
      const tx = cx + nx * (half + 12), ty = cy + ny * (half + 12);
      const t = txt(mg, { class: "fare-mark-label", x: tx, y: ty + 11, "text-anchor": nx < -0.3 ? "end" : nx > 0.3 ? "start" : "middle" }, `${name} +${money(cents)}`);
      el("title", {}, t).textContent = `${name} surcharge: ${money(cents)}`;
    }
  }
  function drawBartSegment(a, b, line) {
    const s = samples[line];
    if (!s || s.at[a] === undefined || s.at[b] === undefined) return;
    const [i, j] = [Math.min(s.at[a], s.at[b]), Math.max(s.at[a], s.at[b])];
    if (j - i >= 1) el("path", { d: pathD(s.pts.slice(i, j + 1)), class: "line", stroke: LINE_STYLE[line].color, "stroke-width": LINE_W }, routeLayer);
  }

  // ---------- Legend ----------
  // First departure to last arrival across the operator's timetable.
  function clock12(m) { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60); return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")}${h < 12 ? "am" : "pm"}`; }
  // When BART's first trains leave, by day type, for the "Daytime Service" heading.
  function bartStarts() {
    const first = { wk: Infinity, sa: Infinity, su: Infinity };
    for (const p of TR.patterns) {
      if (TR.routes[p.r][0] !== "BART") continue;
      for (const [svc, start] of p.t) {
        const mask = TR.services[svc][2], m = ((start % 1440) + 1440) % 1440;
        if (m < 180 || m > 720) continue; // morning starts only
        if (mask & 31) first.wk = Math.min(first.wk, m);
        if (mask & 32) first.sa = Math.min(first.sa, m);
        if (mask & 64) first.su = Math.min(first.su, m);
      }
    }
    const hr = (m) => { const h = Math.ceil(m / 60); return `${((h + 11) % 12) + 1}${h < 12 ? "am" : "pm"}`; }; // roughly: the hour service is under way
    const { wk, sa, su } = first;
    if (hr(wk) === hr(sa) && hr(sa) === hr(su)) return `Every day ${hr(wk)}`;
    return [["Mon–Fri", wk], ["Sat", sa], ["Sun", su]].filter(([, m]) => isFinite(m)).map(([d, m]) => `${d} ${hr(m)}`).join(" · ");
  }
  function serviceHours(ag, specials = false) {
    const span = { wk: [Infinity, -Infinity], we: [Infinity, -Infinity] };
    const day = (m) => ((((m - 180) % 1440) + 1440) % 1440) + 180;
    for (const p of TR.patterns) {
      if (TR.routes[p.r][0] !== ag) continue;
      for (const [svc, start, oi] of p.t) {
        const [, , mask, adds] = TR.services[svc];
        if (!mask && !specials) continue; // one-off dated trips (events, holidays)
        let wk = mask & 31, we = mask & 96;
        if (!mask) for (const d of adds.slice(0, 7)) { const w = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T12:00:00Z`).getUTCDay(); if (w === 0 || w === 6) we = 1; else wk = 1; }
        const o = p.o[oi], a = day(start), b = day(start + o[o.length - 1]);
        for (const [k, on] of [["wk", wk], ["we", we]]) if (on) { span[k][0] = Math.min(span[k][0], a); span[k][1] = Math.max(span[k][1], b); }
      }
    }
    if (!specials && !isFinite(span.wk[0]) && !isFinite(span.we[0])) return serviceHours(ag, true);
    const f = ([a, b]) => (isFinite(a) ? `${clock12(a)} – ${clock12(b)}` : "");
    const wk = f(span.wk), we = f(span.we);
    if (wk && we) return wk === we ? `(Every day ${wk})` : `(Mon–Fri ${wk} · Sat–Sun ${we})`;
    return wk ? `(Mon–Fri ${wk})` : we ? `(Sat–Sun ${we})` : "";
  }
  // Legend: three collapsible sections in the map's corner (map key, BART, other services).
  function legendSection(key, title, openByDefault) {
    const sec = document.createElement("section"), head = document.createElement("button"), body = el("svg", { class: "lg-body" }, sec);
    sec.className = "lg-sec"; head.type = "button"; head.className = "lg-head";
    head.innerHTML = `<span>${title}</span><span class="chev" aria-hidden="true">▾</span>`;
    sec.prepend(head); legendSvg.append(sec);
    let open = openByDefault;
    try { const v = localStorage.getItem("legend-" + key); if (v) open = v === "1"; } catch (e) {}
    const set = (o) => { sec.classList.toggle("collapsed", !o); head.setAttribute("aria-expanded", o); try { localStorage.setItem("legend-" + key, o ? "1" : "0"); } catch (e) {} };
    set(open);
    let timer = 0;
    head.onclick = () => { // the section slides open or shut
      const o = sec.classList.contains("collapsed");
      clearTimeout(timer); body.classList.remove("sliding"); body.style.height = "";
      if (o) set(true);
      const h = body.getBoundingClientRect().height;
      body.classList.add("sliding"); body.style.height = (o ? 0 : h) + "px"; void body.getBoundingClientRect();
      body.style.height = (o ? h : 0) + "px";
      timer = setTimeout(() => { if (!o) set(false); body.classList.remove("sliding"); body.style.height = ""; }, 220);
    };
    return body;
  }
  function drawLegend() {
    const W = 400;
    // Map key
    const rows = [["rail", "Rail Connection"], ["light", "Light Rail Connection"], ["parking", "Parking"], [null, "Transfer"],
      ["link", "Transit Connection"], ["fare", "Fare Surcharge"]];
    const mk = legendSection("key", "Map Key", true), colW = W / 2, rh = 32;
    rows.forEach(([icon, label], i) => {
      if (icon === false) return;
      const cx = 10 + (i % 2) * colW, ry = 6 + Math.floor(i / 2) * rh, cy = ry + rh / 2;
      const filt = ["rail", "light", "parking"].includes(icon);
      const rg = el("g", filt ? { class: "lrow krow", "data-key": icon, tabindex: 0, role: "button", "aria-label": "Show only stations with " + label.toLowerCase() } : {}, mk);
      if (filt) el("rect", { class: "lrow-bg", x: cx - 6, y: ry + 1, width: colW - 8, height: rh - 2, rx: 4 }, rg);
      if (icon && MAP.keyIcons[icon]) {
        const ic = MAP.keyIcons[icon], ig = el("g", { transform: `translate(${cx} ${cy - 11}) scale(0.6) translate(${-ic.ox} ${-ic.oy})` }, rg);
        for (const p of ic.parts) el("path", { d: p.d, fill: p.f || "none", ...(p.s ? { stroke: p.s, "stroke-width": p.w } : {}) }, ig);
      } else if (icon === "link") {
        el("line", { x1: cx + 6, y1: cy, x2: cx + 18, y2: cy, stroke: "#4f585e", "stroke-width": 10, "stroke-linecap": "round" }, rg);
        el("line", { x1: cx + 6, y1: cy, x2: cx + 18, y2: cy, stroke: "#fff", "stroke-width": 6, "stroke-linecap": "round" }, rg);
      } else if (icon === "ctlim" || icon === "ctexp") {
        txt(rg, { class: icon === "ctexp" ? "ct-express" : "ct-limited", x: cx + 11, y: cy + 5, "font-size": 15, "text-anchor": "middle", fill: "#231f20" }, "Ab");
      } else if (icon === "fare") {
        // the surcharge mark, the same height as the other icons
        el("line", { class: "fare-mark", x1: cx + 11, y1: cy - 11, x2: cx + 11, y2: cy + 11, style: "stroke-width: 7px; stroke-dasharray: 6 2" }, rg);
      } else for (let c = 0; c < 3; c++) el("circle", { cx: cx + 4 + c * 8, cy, r: 4.5, fill: "#fff", stroke: "#4f585e", "stroke-width": 2 }, rg);
      txt(rg, { x: cx + 32, y: cy + 5, "font-size": 14, "font-weight": 700, fill: "#231f20" }, label);
    });
    mk.setAttribute("viewBox", `0 0 ${W} ${12 + Math.ceil(rows.length / 2) * rh}`);

    // BART
    const bt = legendSection("bart", `<img src="assets/bart-logo.svg" alt="BART"> <span class="lg-title"><span>Daytime Service</span><small>${bartStarts()} – 9pm</small></span>`, true), bh = 28;
    Object.entries(LINE_STYLE).forEach(([key, s], i) => {
      const ry = 6 + i * bh, cy = ry + bh / 2;
      const row = el("g", { class: "lrow", "data-line": key, tabindex: 0, role: "button", "aria-label": "Show " + s.name }, bt);
      el("rect", { class: "lrow-bg", x: 4, y: ry + 1, width: W - 8, height: bh - 2, rx: 4 }, row);
      el("rect", { x: 10, y: cy - 10, width: 20, height: 20, fill: s.color }, row);
      if (key === "oak") el("path", { class: "on-light", d: PLANE, fill: "#231f20", transform: `translate(12 ${cy - 8}) scale(0.67)` }, row);
      else txt(row, { class: s.dark ? "on-light" : "", x: 20, y: cy + 5, "font-size": 13, "font-weight": 700, "text-anchor": "middle", fill: s.dark ? "#231f20" : "#fff" }, s.letter);
      txt(row, { x: 38, y: cy + 5, "font-size": 14, "font-weight": 700, fill: "#231f20" }, s.name);
      txt(row, { x: 136, y: cy + 5, "font-size": 13, fill: "#231f20" }, s.route);
    });
    bt.setAttribute("viewBox", `0 0 ${W} ${12 + 6 * bh}`);

    // Other services
    const ot = legendSection("other", "Other Services", false), oh = 42;
    OTHER.forEach((key, i) => {
      const s = SYSTEM[key], ry = 6 + i * oh, cy = ry + 15;
      const row = el("g", { class: "lrow", "data-sys": key, tabindex: 0, role: "button", "aria-label": "Show " + s.name }, ot);
      el("rect", { class: "lrow-bg", x: 4, y: ry + 1, width: W - 8, height: oh - 2, rx: 4 }, row);
      const x0 = 10, x1 = 50;
      if (key === "VTA") VTA_LINES.forEach((n, j) => el("rect", { x: x0, y: cy - 7 + j * 5, width: x1 - x0, height: 3.5, fill: VTA_COLORS[n] }, row));
      else if (key === "MUNI") MUNI_LINES.forEach((n, j) => el("rect", { x: x0, y: cy - 8 + j * 2.8, width: x1 - x0, height: 2.2, fill: MUNI_COLORS[n] }, row));
      else {
        const gapW = 5, third = (x1 - x0 - 2 * gapW) / 3, sw = Math.min(8, s.w * 0.6);
        if (s.dash) for (let j = 0; j < 3; j++) el("rect", { x: x0 + j * (third + gapW), y: cy - sw / 2, width: third, height: sw, fill: s.color }, row);
        else el("rect", { x: x0, y: cy - sw / 2, width: x1 - x0, height: sw, fill: s.color }, row);
        if (s.rail) { const inner = (x1 - x0 - 4 * gapW) / 3; for (let j = 0; j < 3; j++) el("rect", { x: x0 + gapW + j * (inner + gapW), y: cy - 1, width: inner, height: 2, fill: "#fff" }, row); }
      }
      const L = LOGO[key];
      let tx = 62;
      if (L) {
        const lw = L.wide ? Math.round(18 * L.wide) : 18;
        if (L.invert) el("rect", { x: 60, y: cy - 10, width: 18, height: 18, rx: 2, fill: s.color }, row);
        el("image", { href: L.src, x: 60 + (L.invert ? 2 : 0), y: cy - 10 + (L.invert ? 2 : 0), width: L.invert ? 14 : lw, height: L.invert ? 14 : 18, class: L.invert ? "inv" : "" }, row);
        tx = 60 + lw + 6;
      }
      if (!L || !L.wide) txt(row, { x: tx, y: cy + 4, "font-size": 14, "font-weight": 700, fill: "#231f20" }, s.name);
      const hrs = serviceHours(key);
      if (hrs) txt(row, { class: "hours", x: 62, y: cy + 20, "font-size": 11.5, "font-style": "italic", fill: "#231f20" }, hrs);
    });
    ot.setAttribute("viewBox", `0 0 ${W} ${12 + OTHER.length * oh}`);
  }

  // ---------- Pan & zoom ----------
  const HOME = { x: -420, y: -1180, w: 4600, h: 4900 };
  const ALL = { x: -480, y: -1220, w: 4750, h: 5000 };
  let view = { ...HOME };
  const BOUNDS = { x: -600, y: -1260, w: 4900, h: 5300 }; // the map can't be panned past these
  function clampView() {
    for (const [p, s] of [["x", "w"], ["y", "h"]]) {
      const lo = BOUNDS[p], hi = BOUNDS[p] + BOUNDS[s];
      const a = Math.min(lo, hi - view[s]), b = Math.max(lo, hi - view[s]); // a view wider than the map just has to cover it
      view[p] = Math.min(Math.max(view[p], a), b);
    }
  }
  // Station click circles keep a fixed size on screen once you zoom in, so close stops can be told apart.
  let hitCircles = null;
  function scaleHits() {
    if (!hitCircles || !hitCircles.length) hitCircles = [...svg.querySelectorAll("circle.hit")].map((c) => [c, +c.getAttribute("r"), c.closest(".ostation") ? 12 : 16]);
    const r = svg.getBoundingClientRect(); if (!r.width) return;
    const perPx = Math.max(view.w / r.width, view.h / r.height);
    for (const [c, base, px] of hitCircles) c.setAttribute("r", Math.max(Math.min(base, px * perPx), 0.5));
  }
  function applyView() {
    clampView();
    svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
    svg.classList.toggle("wide", view.w > HOME.w * 1.25);
    scaleHits();
  }
  applyView();
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  const clientToSvg = (cx, cy) => { const pt = svg.createSVGPoint(); pt.x = cx; pt.y = cy; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
  function zoom(factor, cx, cy) {
    const nw = Math.min(ALL.w * 1.2, Math.max(HOME.w / 400, view.w * factor)), f = nw / view.w; // zoom in as far as you like
    const c = cx === undefined ? { x: view.x + view.w / 2, y: view.y + view.h / 2 } : clientToSvg(cx, cy);
    view = { x: c.x - (c.x - view.x) * f, y: c.y - (c.y - view.y) * f, w: view.w * f, h: view.h * f }; userMoved = true;
    applyView(); afterView();
  }
  svg.addEventListener("wheel", (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); }, { passive: false });
  $("zoomIn").onclick = () => zoom(1 / 1.4);
  $("zoomOut").onclick = () => zoom(1.4);
  // The starting view: fit the network into the part of the map nothing is covering (legend, buttons), for any screen.
  const CORE = { x: 150, y: 150, w: 3150, h: 2700 }; // BART and its nearest neighbours, for narrow screens
  function homeView() {
    const r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return { ...HOME };
    const phone = r.width < 700, box = phone ? CORE : HOME;
    const hud = $("legendSvg"), hudR = !phone && hud.closest(".map-wrap") ? hud.getBoundingClientRect() : null;
    const pad = { l: 12 + (hudR && hudR.height > r.height * 0.3 ? hudR.width + 12 : 0), r: phone ? 12 : 64, t: 12, b: phone ? 52 : 28 };
    const aw = Math.max(50, r.width - pad.l - pad.r), ah = Math.max(50, r.height - pad.t - pad.b);
    const s = Math.max(box.w / aw, box.h / ah); // map units per pixel
    return { x: box.x - pad.l * s - (aw * s - box.w) / 2, y: box.y - pad.t * s - (ah * s - box.h) / 2, w: r.width * s, h: r.height * s };
  }
  const goHome = () => { view = homeView(); applyView(); };
  $("zoomReset").onclick = () => { goHome(); hideTip(); };
  let userMoved = false;
  window.addEventListener("resize", () => { if (!userMoved) goHome(); });
  { // Phones: the panel is a bottom sheet with Trip Planner / Map Legend tabs; the legend moves into it.
    const mq = window.matchMedia("(max-width: 900px)"), layout = document.querySelector(".layout");
    const hud = $("legendSvg"), home = hud.parentNode, homeNext = hud.nextSibling, tabs = document.querySelectorAll(".sheet-tabs [data-tab]");
    let tab = "plan";
    const show = (t) => {
      tab = t;
      tabs.forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === t));
      $("sheetPlan").hidden = t !== "plan"; $("sheetLegend").hidden = t !== "legend";
      layout.classList.toggle("tab-legend", t === "legend"); // the legend takes the whole screen on phones
      requestAnimationFrame(() => { if (!userMoved) goHome(); });
    };
    const btn = $("sheetMin");
    const setMin = (min) => { layout.classList.toggle("sheet-min", min); btn.textContent = min ? "▲" : "▼"; btn.setAttribute("aria-label", min ? "Show panel" : "Hide panel"); requestAnimationFrame(() => { if (!userMoved) goHome(); }); };
    let swallowClick = false;
    tabs.forEach((b) => (b.onclick = () => {
      if (swallowClick) { swallowClick = false; return; } // that was the end of a drag, not a tap
      if (b.dataset.tab === tab && !layout.classList.contains("sheet-min")) slideAway();
      else if (layout.classList.contains("sheet-min")) { show(b.dataset.tab); slideOpen(); }
      else { show(b.dataset.tab); setMin(false); }
    }));
    // Drag the sheet by its grab bar or tabs: it follows your finger; a hard flick down (or near-closed) slides it away.
    const panel = document.querySelector(".panel"), tabBar = document.querySelector(".sheet-tabs");
    let drag = null;
    const barH = () => tabBar.getBoundingClientRect().height + 14;
    const maxH = () => layout.getBoundingClientRect().height * 0.92;
    const slideAway = () => {
      panel.classList.remove("dragging");
      panel.style.height = panel.getBoundingClientRect().height + "px"; panel.style.maxHeight = "none";
      panel.classList.add("sliding"); void panel.offsetHeight; // start from where the sheet is now
      panel.style.height = barH() + "px";
      setTimeout(() => { setMin(true); panel.style.height = ""; panel.style.maxHeight = ""; panel.classList.remove("sliding"); }, 240);
    };
    // Open from just the tabs: grow to the sheet's own height.
    const slideOpen = () => {
      const h0 = panel.getBoundingClientRect().height;
      setMin(false);
      const h1 = panel.getBoundingClientRect().height;
      panel.classList.add("sliding"); panel.style.height = h0 + "px"; void panel.offsetHeight;
      panel.style.height = h1 + "px";
      setTimeout(() => { panel.style.height = ""; panel.classList.remove("sliding"); if (!userMoved) goHome(); }, 240);
    };
    for (const area of [document.querySelector(".sheet-grab"), tabBar]) area.addEventListener("pointerdown", (e) => {
      if (!mq.matches) return;
      drag = { y0: e.clientY, h0: panel.getBoundingClientRect().height, moved: false, pts: [[e.clientY, performance.now()]], id: e.pointerId, area };
    });
    window.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = e.clientY - drag.y0;
      if (!drag.moved) {
        if (Math.abs(dy) < 6) return;
        drag.moved = true;
        drag.area.setPointerCapture?.(e.pointerId);
        panel.classList.add("dragging");
        if (layout.classList.contains("sheet-min")) { setMin(false); drag.h0 = barH(); }
      }
      drag.pts.push([e.clientY, performance.now()]); if (drag.pts.length > 6) drag.pts.shift();
      if (tab === "plan") { panel.style.maxHeight = "none"; panel.style.height = Math.min(maxH(), Math.max(barH(), drag.h0 - dy)) + "px"; }
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null;
      if (!d.moved) return;
      swallowClick = true; setTimeout(() => (swallowClick = false), 50);
      panel.classList.remove("dragging");
      const [[y1, t1], [y2, t2]] = [d.pts[0], d.pts[d.pts.length - 1]], v = (y2 - y1) / Math.max(1, t2 - t1); // px per ms, down is +
      const h = panel.getBoundingClientRect().height, dy = e.clientY - d.y0;
      if (v > 0.6 || (tab === "plan" ? h < barH() + 70 : dy > 80)) slideAway();
      else if (tab === "plan" && v < -0.6) panel.style.height = Math.round(maxH() * 0.85) + "px";
      requestAnimationFrame(() => setTimeout(() => { if (!userMoved) goHome(); }, 260));
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    btn.onclick = () => (layout.classList.contains("sheet-min") ? slideOpen() : slideAway());
    const place = () => {
      if (mq.matches) { $("sheetLegend").append(hud); show(tab); }
      else { home.insertBefore(hud, homeNext); $("sheetPlan").hidden = false; $("sheetLegend").hidden = true; layout.classList.remove("sheet-min", "tab-legend"); }
    };
    place();
    setMin(false);
    mq.addEventListener("change", place);
  }
  { // Collapse the trip planner to give the map the whole width.
    const layout = document.querySelector(".layout"), btn = $("panelToggle");
    const set = (open) => {
      layout.classList.toggle("panel-collapsed", !open);
      btn.textContent = open ? "»" : "«";
      btn.setAttribute("aria-label", open ? "Hide trip planner" : "Show trip planner"); btn.title = btn.getAttribute("aria-label");
      btn.setAttribute("aria-expanded", open);
      try { localStorage.setItem("plannerOpen", open ? "1" : "0"); } catch (e) {}
    };
    let saved = null; try { saved = localStorage.getItem("plannerOpen"); } catch (e) {}
    set(saved ? saved === "1" : window.innerWidth > 700); // phones start with just the map
    btn.onclick = () => set(layout.classList.contains("panel-collapsed"));
  }
  $("zoomAll").onclick = () => { view = { ...ALL }; applyView(); hideTip(); };
  const pointers = new Map();
  let dragMoved = 0, pinchDist = 0;
  svg.addEventListener("pointerdown", (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = 0;
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinchDist = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  svg.addEventListener("pointermove", (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (pointers.size === 1) {
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      dragMoved += Math.abs(dx) + Math.abs(dy);
      if (dragMoved > 4) {
        if (!svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId);
        svg.classList.add("dragging");
        const rect = svg.getBoundingClientRect(), s = Math.max(view.w / rect.width, view.h / rect.height);
        view.x -= dx * s; view.y -= dy * s; userMoved = true;
        applyView(); afterView();
      }
    } else if (pointers.size === 2) {
      pointers.set(e.pointerId, cur);
      const [a, b] = [...pointers.values()], dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist) zoom(pinchDist / dist, (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinchDist = dist; dragMoved = 99;
      return;
    }
    pointers.set(e.pointerId, cur);
  });
  const endPointer = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinchDist = 0; svg.classList.remove("dragging"); };
  svg.addEventListener("pointerup", endPointer);
  svg.addEventListener("pointercancel", endPointer);

  // ---------- State ----------
  const pad = (n) => String(n).padStart(2, "0");
  const now = new Date();
  const state = {
    stops: [], rider: "adult", roundTrip: false, when: "depart", live: false, buses: true,
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:${pad(Math.floor(now.getMinutes() / 15) * 15)}`, ret: "17:00", pick: {}, pages: {},
    pinned: new Set(), hoverSys: null,
  };
  const known = (id) => BY[id] || CX[id];
  const normId = (s) => sel(s.includes(":") ? s : "BART:" + s);
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    state.stops = (h.get("stops") || "").split(",").filter(Boolean).map(normId).filter(known);
    if (RIDERS[h.get("rider")]) state.rider = h.get("rider");
    state.roundTrip = h.get("rt") === "1";
    state.live = h.get("live") === "1";
    state.buses = h.get("bus") !== "0";
    for (const k of ["date", "time", "when", "ret"]) if (h.get(k)) state[k] = h.get(k);
    for (const k of ["perWeek", "rate", "cadence", "untilYear"]) if (h.get(k) !== null) $(k).value = h.get(k);
  }
  function writeHash() {
    const h = new URLSearchParams();
    if (state.stops.length) h.set("stops", state.stops.join(","));
    if (state.rider !== "adult") h.set("rider", state.rider);
    if (state.roundTrip) { h.set("rt", "1"); h.set("ret", state.ret); }
    if (state.live) h.set("live", "1");
    if (!state.buses) h.set("bus", "0");
    for (const k of ["date", "time", "when"]) h.set(k, state[k]);
    for (const k of ["perWeek", "rate", "cadence", "untilYear"]) h.set(k, $(k).value);
    if (/(^|[#&])edit\b/.test(location.hash)) h.set("edit", "");
    history.replaceState(null, "", "#" + h.toString());
  }

  // ---------- Planning ----------
  const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
  let plans = [];
  function planAll() {
    plans = [];
    const pairs = [];
    for (let i = 1; i < state.stops.length; i++) pairs.push([state.stops[i - 1], state.stops[i], false]);
    if (state.roundTrip && state.stops.length > 1) pairs.push([state.stops[state.stops.length - 1], state.stops[0], true]);
    let clock = toMin(state.time), arriveBy = state.when === "arrive";
    pairs.forEach(([from, to, isReturn], i) => {
      if (isReturn) { clock = Math.max(clock, toMin(state.ret)); arriveBy = false; }
      const key = `${i}:${from}>${to}`;
      const pages = state.pages[key] || [];
      const start = pages.length ? pages[pages.length - 1] : clock;
      const options = from === to ? [] : planCached(from, to, start, arriveBy && i === 0 && !pages.length);
      const pick = Math.min(state.pick[key] || 0, Math.max(0, options.length - 1));
      plans.push({ from, to, isReturn, options, pick, key, paged: pages.length > 0 });
      if (options[pick]) clock = options[pick].arr;
      arriveBy = false;
    });
  }
  const chosen = () => plans.map((p) => p.options[p.pick]).filter(Boolean);
  const planMemo = new Map();
  function planCached(from, to, time, arriveBy) {
    const k = [from, to, state.date, time, arriveBy, state.rider, state.buses].join("|");
    if (!planMemo.has(k)) {
      if (planMemo.size > 400) planMemo.clear();
      planMemo.set(k, PL.plan(members(from), members(to), { date: state.date, time, arriveBy, rider: state.rider, buses: state.buses, maxResults: 4 }));
    }
    return planMemo.get(k);
  }

  // ---------- BART fare components ----------
  const COMP = {
    minimum: { label: "Base fare", color: "#626262" }, distance: { label: "Distance", color: "#0064a8" },
    transbay: { label: "Transbay Tube", color: "#7b3fa0" }, dalyCity: { label: "Daly City surcharge", color: "#d0661b" },
    sanMateo: { label: "San Mateo County surcharge", color: "#13897a" }, sfo: { label: "SFO premium", color: "#b50012" },
    oak: { label: "OAK Airport premium", color: "#8a8f96" }, oakOnly: { label: "OAK Airport connector", color: "#8a8f96" },
    excursion: { label: "Excursion fare", color: "#444b53" }, adjust: { label: "Fare-table adjustment", color: "#ce4814" },
  };
  function components(o, d) {
    const total = fare("adult", o, d);
    if (o === d) return [{ key: "excursion", cents: total }];
    if (o === "OAKL" || d === "OAKL") {
      const other = o === "OAKL" ? d : o;
      if (other === "COLS") return [{ key: "oakOnly", cents: total }];
      return [...components(other, "COLS"), { key: "oak", cents: total - fare("adult", other, "COLS") }];
    }
    const items = [{ key: "minimum", cents: P.minimum }];
    const smc = SAN_MATEO.has(o) || SAN_MATEO.has(d);
    if (WEST.has(o) !== WEST.has(d)) items.push({ key: "transbay", cents: P.transbay });
    if (smc) items.push({ key: "sanMateo", cents: P.sanMateo });
    else if (o === "DALY" || d === "DALY") items.push({ key: "dalyCity", cents: P.dalyCity });
    if (o === "SFIA" || d === "SFIA") items.push({ key: "sfo", cents: P.sfo });
    const rest = total - items.reduce((s, i) => s + i.cents, 0);
    if (rest > 0) items.splice(1, 0, { key: "distance", cents: rest, note: `${miles(o, d).toFixed(1)} mi` });
    else if (rest < 0) items.push({ key: "adjust", cents: rest });
    return items;
  }

  // ---------- Formatting ----------
  const money = (c) => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const round5 = (c) => Math.round(c / 5) * 5;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function clock(m) {
    const day = Math.floor(m / 1440), t = ((m % 1440) + 1440) % 1440, h = Math.floor(t / 60);
    return `${((h + 11) % 12) + 1}:${pad(t % 60)} ${h < 12 ? "am" : "pm"}${day > 0 ? " +1" : day < 0 ? " −1" : ""}`;
  }
  const fareText = (f) => (f.complete ? money(f.total) : f.total ? money(f.total) + "+" : "Fare varies");
  const dur = (m) => (m >= 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m} min`);
  function bartLine(route) { return { Y: "yellow", R: "red", O: "orange", G: "green", B: "blue" }[(route.short || "")[0]] || ((route.short || "").startsWith("Grey") ? "oak" : "red"); }
  const legColor = (l) => (l.agency === "BART" ? LINE_STYLE[bartLine(l.route)].color : l.agency === "VTA" ? VTA_COLORS[l.route.short] || SYSTEM.VTA.color
    : l.agency === "MUNI" ? MUNI_COLORS[(l.route.short || "").trim()] || SYSTEM.MUNI.color : SYSTEM[l.agency].color);
  const darker = (hex) => "#" + hex.slice(1).match(/\w\w/g).map((h) => Math.round(parseInt(h, 16) * 0.6).toString(16).padStart(2, "0")).join("");
  const logoBadge = (ag) => {
    const L = LOGO[ag];
    const bg = L.invert ? `background:${SYSTEM[ag].color};border-color:${darker(SYSTEM[ag].color)}` : "";
    return `<i class="logo${L.wide ? " wide" : ""}${L.invert ? " inv" : ""}" style="${bg}"><img src="${L.src}" alt="${SYSTEM[ag].name}"></i>`;
  };
  const BUS_SVG = `<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="${BUS_ICON}" fill="currentColor"/></svg>`;
  const busBadge = (l) => { const c = SYSTEM[l.agency].color; return `<i class="bus" style="background:${c};border-color:${darker(c)}" title="${esc(SYSTEM[l.agency].name)}">${BUS_SVG}<span>${esc(l.route.short || SYSTEM[l.agency].name)}</span></i>`; };
  const PLANE_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" aria-label="Airport"><path d="${PLANE}" fill="currentColor"/></svg>`;
  const badge = (fill, edge, letter, dark) => letter === "✈" ? `<i style="background:${fill};border-color:${edge};color:#231f20">${PLANE_SVG}</i>` : `<i${letter.length > 2 ? ' class="squash"' : ""} style="background:${fill};border-color:${edge};color:${dark ? "#231f20" : "#fff"}">${letter.length > 2 ? `<span>${letter}</span>` : letter}</i>`;
  const bartBadge = (line) => badge(LINE_STYLE[line].color, OUTLINE[line], LINE_STYLE[line].letter, LINE_STYLE[line].dark);
  const sysLetter = { CT: "CT", AMTK: "CC", ACE: "ACE", SMART: "SM", VTA: "LR", SFBF: "⛴", GGF: "⛴" };
  const badges = (list) => `<span class="lb">${list.join("")}</span>`;
  function stationBadges(id) {
    const groups = []; // one group per service: its logo, then its line letters (which share borders)
    for (const m of members(id)) {
      const g = [];
      if (isBart(m)) g.push(logoBadge("BART"), ...Object.keys(LINE_STYLE).filter((l) => bartLines[ab(m)]?.has(l)).map(bartBadge));
      else if (agencyOf(m) === "VTA") {
        g.push(logoBadge("VTA"));
        const lines = [...new Set(TR.patterns.filter((p) => p.s.some((i) => TR.stations[i][0] === m)).map((p) => TR.routes[p.r][1]))].filter((n) => VTA_LINES.includes(n)).sort();
        g.push(...lines.map((n) => badge(VTA_COLORS[n], darker(VTA_COLORS[n]), n[0], false)));
      } else if (agencyOf(m) === "MUNI") {
        if (!svg.classList.contains("muni-on")) continue; // Muni is only listed while it's switched on
        g.push(logoBadge("MUNI"));
        const lines = [...new Set(TR.patterns.filter((p) => p.s.some((i) => TR.stations[i][0] === m)).map((p) => TR.routes[p.r][1].trim()))].sort();
        g.push(...lines.map((n) => badge(MUNI_COLORS[n], darker(MUNI_COLORS[n]), n, false)));
      } else g.push(LOGO[agencyOf(m)] ? logoBadge(agencyOf(m)) : badge(SYSTEM[agencyOf(m)].color, darker(SYSTEM[agencyOf(m)].color), sysLetter[agencyOf(m)], false));
      groups.push(`<span class="svc">${g.join("")}</span>`);
    }
    return badges([...new Set(groups)]);
  }
  const chip = (l) => {
    if (l.kind === "bus") return badges([busBadge(l)]);
    if (l.agency === "BART") return badges([logoBadge("BART"), bartBadge(bartLine(l.route))]);
    const c = legColor(l);
    if (l.agency !== "VTA" && LOGO[l.agency]) return badges([logoBadge(l.agency)]);
    const letter = l.agency === "VTA" ? (l.route.short || "L")[0] : l.agency === "MUNI" ? (l.route.short || "M").trim() : sysLetter[l.agency];
    return badges([badge(c, darker(c), letter, false)]);
  };

  // ---------- Panel ----------
  // Station lists: the bigger systems are split by line (stations in route order); the rest are one alphabetical group.
  const stationOptions = (() => {
    const opt = (id) => `<option value="${id}">${esc(NAME(id))}</option>`;
    const group = (label, ids) => (ids.length ? `<optgroup label="${esc(label)}">${[...new Set(ids)].map(opt).join("")}</optgroup>` : "");
    const placed = (id) => isBart(id) || OV.pos[id];
    const byLine = (ag, line) => Object.entries(vtaOrder[line] || {}).filter(([id]) => agencyOf(id) === ag && placed(id)).sort((x, y) => x[1] - y[1]).map(([id]) => sel(id));
    const longName = (ag, short) => { const r = TR.routes.find((r) => r[0] === ag && r[1].trim() === short); return r && r[2] ? r[2].trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : ""; };
    let html = "";
    for (const [line, st] of Object.entries(LINE_STYLE)) html += group(`BART · ${st.name}`, (DATA.lines[line] || []).map((c) => sel("BART:" + c)));
    for (const k of OTHER) {
      if (k === "VTA") for (const l of VTA_LINES) html += group(`VTA · ${l}`, byLine("VTA", l));
      else if (k === "MUNI") for (const l of MUNI_LINES) html += group(`Muni · ${l} ${longName("MUNI", l)}`.trim(), byLine("MUNI", l));
      else html += group(SYSTEM[k].name, STN.filter((s) => s.agency === k && placed(s.id)).map((s) => sel(s.id)).sort((x, y) => NAME(x).localeCompare(NAME(y))));
    }
    return html;
  })();
  function renderStops() {
    const n = Math.max(2, state.stops.length);
    let html = "";
    for (let i = 0; i < n; i++) {
      const ph = i === 0 ? "From" : i === n - 1 ? "To" : "Stop";
      html += `<li draggable="true" data-i="${i}" class="${i === 0 ? "first" : i === n - 1 ? "last" : ""}"><span class="grip" aria-hidden="true">⋮⋮</span><span class="tag">${String.fromCharCode(65 + i)}</span><select data-i="${i}" aria-label="${ph}"><option value="">${ph}</option>${stationOptions}</select>${state.stops[i] ? `<button type="button" class="x" data-remove="${i}" aria-label="Remove">×</button>` : ""}</li>`;
    }
    $("stops").innerHTML = html;
    $("stops").querySelectorAll("select").forEach((s) => { s.value = state.stops[+s.dataset.i] || ""; });
  }
  const titleCase = (t) => (t === t.toUpperCase() ? t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : t);
  function legName(l) {
    if (l.kind === "bus") return `${SYSTEM[l.agency].name} ${l.route.short}${l.route.long && l.route.long !== l.route.short ? " " + titleCase(l.route.long) : ""}`.trim();
    if (l.agency === "BART") return LINE_STYLE[bartLine(l.route)].name;
    if (l.agency === "VTA") return `VTA ${l.route.short}`;
    if (l.agency === "MUNI") return `Muni ${l.route.short.trim()} ${l.route.long ? l.route.long.trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : ""}`.trim();
    if (l.agency === "CT") return `Caltrain ${l.route.short}`;
    return SYSTEM[l.agency].name;
  }
  function renderResults() {
    const block = $("resultsBlock");
    block.hidden = state.stops.length < 2;
    $("costBlock").hidden = block.hidden;
    if (block.hidden) return;
    let html = "";
    plans.forEach((p, pi) => {
      html += `<div class="pair"><p class="pair-title">${p.isReturn ? "Return: " : ""}<b>${esc(NAME(p.from))}</b> → <b>${esc(NAME(p.to))}</b></p>`;
      if (!p.options.length) { html += `<p class="none">No trips found for this time.</p></div>`; return; }
      html += `<div class="options">` + p.options.map((o, oi) => {
        const rides = o.legs.filter((l) => l.kind !== "walk");
        return `<button type="button" class="opt${oi === p.pick ? " on" : ""}" data-p="${pi}" data-o="${oi}">
          <span class="t">${clock(o.dep)} – ${clock(o.arr)}</span><span class="f">${fareText(o.fare)}</span>
          <span class="m">${rides.map(chip).join("")} <b>${dur(o.minutes)}</b>${o.transfers ? ` · ${o.transfers} transfer${o.transfers > 1 ? "s" : ""}` : " · direct"}</span><span></span></button>`;
      }).join("") + `</div>`;
      html += `<div class="pager"><button type="button" class="link" data-page="prev" data-p="${pi}" ${p.paged ? "" : "disabled"}>← Earlier</button><button type="button" class="link" data-page="next" data-p="${pi}">Later →</button></div>`;
      const o = p.options[p.pick];
      html += `<ul class="legs">` + o.legs.map((l) => l.kind === "walk"
        ? `<li style="--c:#9aa3ab"><span class="time">${clock(l.dep)}</span> Walk to <b>${esc(NAME(l.to))}</b><div class="sub">${l.minutes} min</div></li>`
        : l.kind === "bus" ? busLeg(l)
        : `<li style="--c:${legColor(l)}"><span class="time">${clock(l.dep)}</span> <b>${esc(NAME(l.from))}</b> ${chip(l)}<div class="sub"><b>${esc(legName(l))}</b>${l.headsign ? " toward " + esc(l.headsign) : ""} · arrive <b>${esc(NAME(l.to))}</b> at <b>${clock(l.arr)}</b></div></li>`).join("") + `</ul>`;
      html += fareTable(o) + `</div>`;
    });
    $("results").innerHTML = html + totalHtml();
  }
  // Bus times are estimates from how often the route runs, so they're marked as approximate.
  function busLeg(l) {
    const every = l.every ? (l.every % 60 === 0 ? `every ${l.every === 60 ? "hour" : l.every / 60 + " hours"}` : `about every ${l.every} min`) : "few trips";
    const stale = PL.busOps[l.agency].stale ? ` · <span class="warn">timetable may be out of date</span>` : "";
    return `<li style="--c:${legColor(l)}"><span class="time">~${clock(l.dep)}</span> <b>${esc(NAME(l.from))}</b> ${chip(l)}`
      + `<div class="sub"><b>${esc(legName(l))}</b> · ${every}${stale}</div>`
      + `<div class="sub">Walk ${l.walkIn} min to <b>${esc(l.fromStop)}</b>, ride about ${l.ride} min to <b>${esc(l.toStop)}</b>, walk ${l.walkOut} min · arrive <b>${esc(NAME(l.to))}</b> at about <b>${clock(l.arr)}</b></div></li>`;
  }
  function fareTable(o) {
    let h = `<table class="fare">`;
    for (const it of o.fare.items) {
      if (it.transfer) { h += `<tr class="part neg"><td>Clipper transfer discount</td><td class="amt">${money(it.amount)}</td></tr>`; continue; }
      h += `<tr class="group"><td><b>${SYSTEM[it.agency].name}</b> <span class="note">${esc(NAME(it.from))} → ${esc(NAME(it.to))}${it.note ? " · " + esc(it.note) : ""}</span></td><td class="amt">${it.amount == null ? "—" : money(it.amount)}</td></tr>`;
      if (it.agency === "BART") for (const c of components(ab(it.from), ab(it.to))) h += `<tr class="part${c.cents < 0 ? " adj" : ""}"><td><span class="swatch" style="background:${COMP[c.key].color}"></span>${COMP[c.key].label}${c.note ? ` · ${c.note}` : ""}</td><td class="amt">${money(c.cents)}</td></tr>`;
      if (it.amount != null && it.adult != null && it.amount !== it.adult) h += `<tr class="part neg"><td>${RIDERS[state.rider].label}</td><td class="amt">${money(it.amount - it.adult)}</td></tr>`;
    }
    return h + `</table>`;
  }
  function totalHtml() {
    const its = chosen();
    if (!its.length) return "";
    const total = its.reduce((s, o) => s + o.fare.total, 0), complete = its.every((o) => o.fare.complete);
    const byAgency = {};
    for (const o of its) for (const it of o.fare.items) if (!it.transfer && it.amount > 0) byAgency[it.agency] = (byAgency[it.agency] || 0) + it.amount;
    const sum = Object.values(byAgency).reduce((a, b) => a + b, 0) || 1;
    const unknown = [...new Set(its.flatMap((o) => o.fare.items.filter((i) => i.amount == null).map((i) => SYSTEM[i.agency].name)))];
    return `<div class="total-bar"><span>Total fare${complete ? "" : ` (plus ${unknown.join(" and ")})`}</span><b>${total || complete ? money(total) : "Varies"}</b></div>
      <div class="stack">${Object.entries(byAgency).map(([k, c]) => `<span title="${SYSTEM[k].name} ${money(c)}" style="flex:${c};background:${SYSTEM[k].color}"></span>`).join("")}</div>
      <div class="stack-key">${Object.entries(byAgency).map(([k, c]) => `<span class="swatch" style="background:${SYSTEM[k].color}"></span>${SYSTEM[k].name} ${Math.round((c / sum) * 100)}%`).join(" &nbsp; ")}</div>`;
  }

  // ---------- Cost over time ----------
  const BASE_YEAR = 2026, NOW_YEAR = Math.max(BASE_YEAR, new Date().getFullYear());
  if (!$("untilYear").value) $("untilYear").value = NOW_YEAR + 10;
  function factor(year) {
    const r = Math.max(0, Number($("rate").value) || 0) / 100, cadence = Number($("cadence").value) || 2;
    return Math.pow(1 + r, Math.floor((year - BASE_YEAR) / cadence) * cadence);
  }
  const tripCost = (year) => chosen().reduce((s, o) => s + o.fare.items.reduce((t, it) => t + (it.amount == null ? 0 : round5(it.amount * factor(year))), 0), 0);
  function renderProjection() {
    const box = $("projection");
    if (!chosen().length) { box.innerHTML = ""; return; }
    const perWeek = Math.max(0, Number($("perWeek").value) || 0);
    const until = Math.min(NOW_YEAR + 40, Math.max(NOW_YEAR, Number($("untilYear").value) || NOW_YEAR));
    const years = [];
    for (let y = NOW_YEAR; y <= until; y++) years.push({ y, trip: tripCost(y), annual: tripCost(y) * perWeek * 52 });
    const cumulative = years.reduce((s, r) => s + r.annual, 0), first = years[0], last = years[years.length - 1];
    const stat = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
    const W = 380, H = 150, pd = { l: 46, r: 6, t: 8, b: 20 }, val = (r) => (perWeek ? r.annual : r.trip);
    const max = Math.max(...years.map(val), 1), bw = (W - pd.l - pd.r) / years.length;
    let bars = [0, 0.5, 1].map((f) => { const y = (H - pd.b - (H - pd.t - pd.b) * f).toFixed(1); return `<line x1="${pd.l}" x2="${W - pd.r}" y1="${y}" y2="${y}" stroke="#eeeeee"/><text x="${pd.l - 6}" y="${+y + 3}" text-anchor="end">${money(Math.round(max * f)).replace(/\.00$/, "")}</text>`; }).join("");
    years.forEach((r, i) => {
      const h = ((H - pd.t - pd.b) * val(r)) / max, x = pd.l + i * bw + bw * 0.12;
      bars += `<rect class="bar" x="${x.toFixed(1)}" y="${(H - pd.b - h).toFixed(1)}" width="${(bw * 0.76).toFixed(1)}" height="${h.toFixed(1)}"><title>${r.y}: ${money(r.trip)} per trip${perWeek ? `, ${money(r.annual)} per year` : ""}</title></rect>`;
      if (years.length <= 12 || i % Math.ceil(years.length / 10) === 0 || i === years.length - 1) bars += `<text x="${(x + bw * 0.38).toFixed(1)}" y="${H - 6}" text-anchor="middle">${String(r.y).slice(2)}</text>`;
    });
    box.innerHTML = `<div class="stats">${stat(money(first.trip), `per trip, ${NOW_YEAR}`)}${stat(money(last.trip), `per trip, ${until}`)}${stat(money(Math.round(first.annual / 12)), `per month, ${NOW_YEAR}`)}${stat(money(cumulative), `total, ${NOW_YEAR}–${until}`)}</div><svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${perWeek ? "Yearly cost" : "Fare per trip"} by year">${bars}</svg>`;
  }

  // ---------- Focus: which systems are shown in full ----------
  let tripSystems = new Set();
  function applyFocus() {
    const f = state.hoverSys ? new Set(state.hoverSys.split(",")) : state.pinned.size ? state.pinned : tripSystems;
    if ([...f].some((s) => s.startsWith("line:"))) f.add("BART");
    const others = [...f].some((s) => s !== "BART" && !s.startsWith("line:"));
    svg.classList.toggle("focus", others || [...f].some((s) => s.startsWith("line:")));
    for (const s of ["BART", ...OTHER]) svg.classList.toggle("f-" + s, f.has(s));
    svg.classList.toggle("sj", f.has("VTA") || f.has("CT"));
    document.querySelectorAll(".lrow").forEach((r) => r.classList.toggle("on", state.pinned.has(r.dataset.sys || "line:" + r.dataset.line)));
    const lines = [...f].filter((k) => k.startsWith("line:")).map((k) => k.slice(5));
    for (const [name, p] of Object.entries(lineEls)) p.classList.toggle("lfaded", lines.length > 0 && !lines.includes(name));
    fadeExtras(f, lines, others || lines.length > 0);
  }
  // Ticks, terminus badges, transfer symbols and callouts that have nothing to do with what's selected fade with their lines.
  function fadeExtras(f, lines, focused) {
    const trip = svg.classList.contains("dim");
    const isOn = (id) => !!stationEls[id] && stationEls[id].g.classList.contains("on");
    const onLine = (code) => lines.some((l) => bartLines[code] && bartLines[code].has(l));
    for (const { e, st, line } of decorInfo) {
      let off = false;
      if (lines.length) off = line ? !lines.includes(line) : st ? !onLine(st) : true;
      if (trip) off = off || (st ? !isOn(sel("BART:" + st)) : true);
      e.classList.toggle("xfade", off);
    }
    for (const t of terminusRows) {
      const off = (trip && !isOn(t.id)) || (focused && ![...t.ags].some((a) => f.has(a)));
      t.row.classList.toggle("xfade", off);
    }
    for (const [id, s] of Object.entries(stationEls)) {
      if (!s.other) continue;
      const off = (trip && !s.g.classList.contains("on")) || (focused && s.syss.length > 1 && !s.syss.some((a) => f.has(a)));
      s.g.classList.toggle("xfade", off);
    }
  }

  // ---------- Map state ----------
  const RAMP = ["#fff7d6", "#ffd65a", "#f99a3e", "#e2533a", "#a3204a", "#5a0f4f"];
  function rampColor(t) {
    t = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
    const i = Math.min(RAMP.length - 2, Math.floor(t)), f = t - i;
    const a = RAMP[i].match(/\w\w/g).map((h) => parseInt(h, 16)), b = RAMP[i + 1].match(/\w\w/g).map((h) => parseInt(h, 16));
    return "#" + a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, "0")).join("");
  }
  function oPath(a, b) {
    const prev = { [a]: null }, q = [a];
    while (q.length) { const u = q.shift(); if (u === b) break; for (const v of oAdj[u] || []) if (!(v in prev)) { prev[v] = u; q.push(v); } }
    if (!(b in prev)) return [];
    const out = [b]; while (prev[out[0]] != null) out.unshift(prev[out[0]]);
    return out;
  }
  function renderMap() {
    routeLayer.replaceChildren();
    const on = new Set(state.stops);
    const its = chosen();
    tripSystems = new Set();
    svg.classList.toggle("dim", its.length > 0);
    for (const o of its) for (const l of o.legs) {
      [l.from, l.to, ...(l.stops || [])].forEach((s) => on.add(sel(s)));
      if (l.kind === "walk") {
        const [pa, pb] = [posOf(l.from), posOf(l.to)];
        if (pa && pb) el("line", { class: "walk-hl", x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1] }, routeLayer);
        continue;
      }
      if (l.kind === "bus") continue; // buses aren't drawn on the map, only the stations they link
      tripSystems.add(l.agency);
      if (l.agency === "BART") {
        const line = bartLine(l.route);
        for (let i = 1; i < l.stops.length; i++) drawBartSegment(ab(l.stops[i - 1]), ab(l.stops[i]), line);
      } else {
        for (let i = 1; i < l.stops.length; i++) {
          const path = oPath(l.stops[i - 1], l.stops[i]);
          for (let j = 1; j < path.length; j++) {
            on.add(sel(path[j]));
            const s = oSeg.get(segKey(path[j - 1], path[j]));
            if (!s) continue;
            const g = el("g", {}, routeLayer);
            drawLine(g, l.agency, s.pts, l.agency === "VTA" ? [l.route.short] : [], 3);
          }
        }
      }
    }
    for (const [id, s] of Object.entries(stationEls)) s.g.classList.toggle("on", on.has(id));
    const charges = new Set();
    for (const o of its) for (const it of o.fare.items) if (it.agency === "BART" && !it.transfer) {
      for (const c of components(ab(it.from), ab(it.to))) charges.add(c.key === "oakOnly" ? "oak" : c.key);
    }
    document.querySelectorAll(".fare-mark-g").forEach((m) => m.classList.toggle("show", charges.has(m.dataset.charge)));
    for (const [code, els] of Object.entries(stationDecor)) els.forEach((e) => e.classList.toggle("on", on.has(sel("BART:" + code))));
    applyFocus();

    heatLayer.replaceChildren(); pinLayer.replaceChildren();
    const from = state.stops.length === 1 && bartOf(state.stops[0]) ? ab(bartOf(state.stops[0])) : null;
    const legend = $("legend");
    legend.hidden = !from;
    if (from) {
      const table = RIDERS[state.rider].table || "adult", vals = IDS.filter((c) => c !== from).map((c) => fare(table, from, c));
      const lo = Math.min(...vals), hi = Math.max(...vals);
      for (const c of IDS) if (c !== from) el("circle", { class: "heat", cx: MAP.stations[c].x, cy: MAP.stations[c].y, r: 17, fill: rampColor(hi > lo ? (fare(table, from, c) - lo) / (hi - lo) : 0) }, heatLayer);
      legend.innerHTML = `<b>BART fares from ${esc(NAME(state.stops[0]))}</b><div class="ramp" style="background:linear-gradient(90deg,${RAMP.join(",")})"></div><div class="ends"><span>${money(lo)}</span><span>${money(hi)}</span></div>`;
    }
    state.stops.forEach((id, i) => {
      const p = posOf(id);
      if (!p) return;
      el("circle", { class: "badge-bg", cx: p[0], cy: p[1], r: 25 }, pinLayer);
      txt(pinLayer, { class: "badge", x: p[0], y: p[1] + 10, "text-anchor": "middle" }, String.fromCharCode(65 + i));
    });
  }

  // ---------- Hover highlight ----------
  let hovered = null;
  const RED = "#e2231a";
  function highlight(id) {
    if (hovered === id) return;
    hoverUnder.replaceChildren(); hoverOver.replaceChildren();
    document.querySelectorAll(".hl-fill").forEach((e) => e.classList.remove("hl-fill"));
    document.querySelectorAll(".hl").forEach((e) => e.classList.remove("hl"));
    hovered = id;
    { // Milpitas' label covers the VTA stops east of it; hide it while one of them is hovered.
      const covered = ["cropley", "hostetter", "berryessa", "penitencia-creek", "mckee", "alum-rock"].map((n) => sel("VTA:" + n));
      const mid = sel("BART:MLPT"), m = stationEls[mid], hide = !!id && covered.includes(id);
      if (m) for (const e of [...m.labels, ...attachedTo(mid, m)]) e.classList.toggle("covered", hide);
    }
    if (!id) return;
    const s = stationEls[id];
    if (!s) return;
    s.g.classList.add("hl");
    if (s.bart && svg.classList.contains("muni-on") && ["EMBR", "MONT", "POWL", "CIVC", "16TH", "24TH", "GLEN", "BALB"].includes(s.bart)) {
      // Muni view: BART's own marks are hidden here, so outline the transfer pill (or mark the BART band) instead.
      const pills = pillsOf[id] || [];
      for (const [p, q, ow, iw] of pills) {
        el("line", { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: RED, "stroke-width": ow + 4, "stroke-linecap": "round" }, hoverOver);
        el("line", { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: "#fff", "stroke-width": iw, "stroke-linecap": "round" }, hoverOver);
      }
      if (!pills.length) { const S = MAP.stations[s.bart]; el("line", { x1: 814 - 22, y1: S.y, x2: 814 + 22, y2: S.y, stroke: RED, "stroke-width": 9, "stroke-linecap": "round" }, hoverOver); }
    }
    if (s.bart) {
      for (const e of stationDecor[s.bart] || []) {
        const fill = e.getAttribute("fill"), b = e.getBBox(), small = Math.max(b.width, b.height) < 30;
        if (small && !e.classList.contains("tick")) continue; // letters inside terminal squares stay as they are
        if (fill === "#ffffff") { if (b.width > 50) e.classList.add("hl-fill"); continue; } // transfer circles turn red
        const c = e.cloneNode(false), w = parseFloat(e.getAttribute("stroke-width")) || 0;
        c.setAttribute("class", "hl-bart"); // hidden with BART's own marks where the Muni view covers them
        c.setAttribute("stroke", RED); c.setAttribute("stroke-width", w + 9); c.setAttribute("stroke-linejoin", "round");
        c.setAttribute("stroke-linecap", "square"); // the red edge carries round the ends of ticks and connectors too
        if (fill !== "none") c.setAttribute("fill", RED);
        hoverUnder.appendChild(c);
      }
    } else if (s.tick && s.tick.tagName === "g") { // Muni stop: the dot or bar turns red
      const c = s.tick.cloneNode(true);
      c.removeAttribute("transform");
      for (const e of c.children) {
        if (e.tagName === "circle") { e.setAttribute("fill", RED); e.setAttribute("stroke", RED); e.setAttribute("r", +e.getAttribute("r") + 2); }
        else if (e.getAttribute("stroke") === "#fff") e.setAttribute("stroke", RED);
        else e.setAttribute("stroke-width", +e.getAttribute("stroke-width") + 4);
      }
      if (s.tick.getAttribute("transform")) c.setAttribute("transform", s.tick.getAttribute("transform"));
      hoverOver.appendChild(c);
    } else if (s.tick) {
      const c = s.tick.cloneNode(false);
      c.setAttribute("class", "otick-hl");
      hoverUnder.appendChild(c);
    }
    const rotated = s.labels.find((t) => /rotate/.test(t.getAttribute("transform") || "")); // a truly angled label (not just moved)
    if (rotated && rotated.tagName === "text") {
      const b = rotated.getBBox();
      el("rect", { class: "hl-box", x: b.x - 6, y: b.y - 3, width: b.width + 12, height: b.height + 6, rx: 5, transform: rotated.getAttribute("transform") }, hoverOver);
      return;
    }
    const off = currentLayout().labels[id] || { dx: 0, dy: 0 };
    const boxes = s.labels.filter((t) => t.tagName === "text" && !t.classList.contains("note") && t.getComputedTextLength() > 0)
      .map((t) => { const b = t.getBBox(); return { x: b.x + off.dx, y: b.y + off.dy, width: b.width, height: b.height }; });
    // The station's icons beside its name (parking, rail connections) are part of the outline too.
    if (boxes.length) for (const e of attachedTo(id, s)) {
      if (e.classList.contains("hit")) continue;
      const b = e.getBBox(); if (!b.width || !b.height) continue;
      const m = e.transform.baseVal.consolidate()?.matrix || { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; // position and scale
      const xs = [], ys = [];
      for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) { xs.push(m.a * x + m.c * y + m.e); ys.push(m.b * x + m.d * y + m.f); }
      boxes.push({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) });
    }
    if (boxes.length) {
      const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
      const x1 = Math.max(...boxes.map((b) => b.x + b.width)), y1 = Math.max(...boxes.map((b) => b.y + b.height));
      el("rect", { class: "hl-box", x: x0 - 8, y: y0 - 5, width: x1 - x0 + 16, height: y1 - y0 + 10, rx: 6 }, hoverOver);
    }
  }

  // ---------- Tooltip ----------
  const tooltip = $("tooltip");
  let tipId = null;
  const lastPt = { x: -1, y: -1 };
  function hideTip() { tipId = null; tooltip.hidden = true; highlight(null); if (state.hoverSys) { state.hoverSys = null; applyFocus(); } }
  function afterView() {
    if (!tipId) return;
    const under = document.elementFromPoint(lastPt.x, lastPt.y)?.closest?.(".station, .ostation");
    if (under && under.dataset.id === tipId) placeTip(); else hideTip();
  }
  function placeTip() {
    const r = svg.getBoundingClientRect(), pt = svg.createSVGPoint(), p0 = posOf(tipId);
    pt.x = p0[0]; pt.y = p0[1] - 20;
    const p = pt.matrixTransform(svg.getScreenCTM());
    tooltip.style.left = p.x - r.left + "px"; tooltip.style.top = p.y - r.top + "px";
    tooltip.style.setProperty("--s", Math.min(1.6, Math.max(0.75, Math.sqrt(HOME.w / view.w))).toFixed(3));
  }
  // Caltrain service at a station: Express / Limited / local, the South County trains, and how many trains stop.
  const CT_INFO = (() => {
    const info = {};
    for (const p of TR.patterns) {
      const [ag, type] = TR.routes[p.r];
      if (ag !== "CT") continue;
      let wk = 0, we = 0;
      for (const [svc] of p.t) { const mask = TR.services[svc][2]; if (mask & 31) wk++; if (mask & 96) we++; }
      for (const i of p.s) {
        const sid = TR.stations[i][0], o = (info[sid] ||= { types: new Set(), wk: 0, we: 0 });
        o.types.add(type); o.wk += wk; o.we += we;
      }
    }
    return info;
  })();
  function caltrainNote(id) {
    const m = members(id).find((x) => agencyOf(x) === "CT"), o = m && CT_INFO[m];
    if (!o) return "";
    const parts = [];
    if (o.types.has("Express")) parts.push("<b>Express stop</b>");
    else if (o.types.has("Limited")) parts.push("<i>Limited stop</i>");
    else if ([...o.types].some((t) => t.startsWith("Local"))) parts.push("Local trains only");
    if (o.types.has("South County") && ![...o.types].some((t) => t !== "South County")) parts.push("<i>South County Connector</i>");
    if (o.wk && o.wk < 16) parts.push(`<i>Select service: ${o.wk} weekday trains</i>`);
    if (!o.we) parts.push("<i>No weekend trains</i>");
    if (!o.wk) parts.push("<i>Weekends only</i>");
    return parts.join(" · ");
  }
  // For Capitol Corridor, ACE, SMART and the ferries: how many departures, when, peak-only patterns, weekends.
  const NOTE_AGS = ["AMTK", "ACE", "SMART", "SFBF", "GGF", "BART"];
  const svcDay = (t) => ((((t - 180) % 1440) + 1440) % 1440) + 180; // minutes into a 3am-to-3am service day
  const STOP_INFO = (() => {
    const info = {};
    for (const p of TR.patterns) {
      const ag = TR.routes[p.r][0];
      if (!NOTE_AGS.includes(ag)) continue;
      const dest = TR.stations[p.s[p.s.length - 1]][0];
      p.s.forEach((si, k) => {
        if (k === p.s.length - 1) return; // arriving at the end of the line isn't a departure
        const o = (info[TR.stations[si][0]] ||= { wk: new Set(), we: new Set(), dirs: {} });
        for (const [svc, start, oi] of p.t) {
          const mask = TR.services[svc][2], t = start + p.o[oi][k];
          if (mask & 31) { o.wk.add(t); (o.dirs[dest] ||= new Set()).add(t); }
          if (mask & 96) o.we.add(t);
        }
      });
    }
    return info;
  })();
  function serviceNote(id) {
    const ms = members(id).filter((m) => STOP_INFO[m]), out = [];
    for (const m of ms) {
      const ag = agencyOf(m), o = STOP_INFO[m], wk = [...o.wk].map(svcDay).sort((x, y) => x - y), we = o.we.size;
      if (ag === "BART") continue; // BART has its own note
      const unit = SYSTEM[ag].ferry ? "sailings" : "trains", parts = [];
      if (wk.length) parts.push(`${wk.length} weekday ${unit}, ${clock12(wk[0])}–${clock12(wk[wk.length - 1])}`);
      const day = (t) => ((t % 1440) + 1440) % 1440, peak = (t) => (day(t) >= 300 && day(t) < 600) || (day(t) >= 900 && day(t) < 1200);
      const am = (t) => day(t) >= 240 && day(t) < 660, pm = (t) => day(t) >= 900 && day(t) < 1260;
      if (wk.length && wk.every(am)) parts.push("<b>Weekday mornings only</b>");
      else if (wk.length && wk.every(pm)) parts.push("<b>Weekday evenings only</b>");
      else if (wk.length && wk.every(peak)) {
        parts.push("<b>Weekday peak only</b>");
        const dirs = Object.entries(o.dirs).filter(([d]) => d !== m);
        if (dirs.length > 1) parts.push(dirs.map(([d, ts]) => { const am = [...ts].filter((t) => day(t) < 720).length * 2 > ts.size; return `<i>to ${esc(NAME(sel(d)))} ${am ? "mornings" : "evenings"}</i>`; }).join(", "));
      }
      if (!we) parts.push("<i>No weekend service</i>");
      else if (we < wk.length / 2) parts.push(`<i>Weekends: ${we} ${unit}</i>`);
      if (parts.length) out.push((ms.length > 1 ? `${esc(SYSTEM[ag].name)}: ` : "") + parts.join(" · "));
    }
    return out.join("<br>");
  }
  // BART: first and last trains, where you can change, and the notes on BART's own map.
  const BART_NOTES = {
    MCAR: "<b>Timed transfer (southbound)</b>: trains wait for each other here",
    "19TH": "<b>Timed transfer (northbound)</b>: trains wait for each other here",
    PITT: "<b>Change trains at the transfer platform</b> for Pittsburg Center and Antioch",
    PCTR: "eBART: change at Pittsburg/Bay Point for the rest of BART",
    ANTC: "eBART: change at Pittsburg/Bay Point for the rest of BART",
    SFIA: "Airport station (fare includes an SFO surcharge) · <i>after 9pm, change here for Millbrae</i>",
    MLBR: "<i>After 9pm, change at SFO for trains to and from Millbrae</i>",
    COLS: "Change here for the <b>OAK Airport</b> connector",
    OAKL: "Airport connector to Coliseum (fare includes an OAK surcharge)",
    BAYF: "Change here between the Blue line and the Green/Orange lines",
    BALB: "Muni Metro J, K and M lines",
  };
  function bartNote(id) {
    const m = members(id).find(isBart);
    if (!m) return "";
    const parts = [], code = ab(m), o = STOP_INFO[m];
    if (BART_NOTES[code]) parts.push(BART_NOTES[code]);
    const others = [...new Set(members(id).filter((x) => !isBart(x)).map(agencyOf))].filter((x) => x !== "MUNI" || svg.classList.contains("muni-on"));
    if (others.length) parts.push(`Connects to ${others.map((x) => esc(SYSTEM[x].name)).join(", ")}`);
    if (o && o.wk.size) { const wk = [...o.wk].map(svcDay).sort((x, y) => x - y); parts.push(`<i>Weekdays ${clock12(wk[0])}–${clock12(wk[wk.length - 1])}</i>`); }
    return parts.join("<br>");
  }
  function showTip(id) {
    tipId = id;
    highlight(id);
    const syss = systemsOf(id), sys = syss.length > 1 || syss[0] !== "BART" ? syss.join(",") : null;
    if (sys !== state.hoverSys && !state.pinned.size) { state.hoverSys = sys; applyFocus(); }
    const last = state.stops[state.stops.length - 1];
    let extra = "";
    if (last && last !== id && bartOf(last) && bartOf(id)) {
      const t = RIDERS[state.rider].table;
      extra = ` · BART ${money(t ? fare(t, ab(bartOf(last)), ab(bartOf(id))) : 0)}`;
    }
    const ct = [bartNote(id), caltrainNote(id), serviceNote(id)].filter(Boolean).join("<br>");
    tooltip.innerHTML = `${stationBadges(id)}<span>${esc(NAME(id))}${extra}${ct ? `<small class="tip-note">${ct}</small>` : ""}</span>`;
    placeTip();
    tooltip.hidden = false;
  }

  // ---------- Render ----------
  function render() {
    planAll();
    renderStops();
    renderMap();
    renderResults();
    renderProjection();
    renderLive();
    writeHash();
  }

  // ---------- What's running at the planner's date and time ----------
  // Suggestions for when a service isn't running (general pointers, not timetables).
  const ALTERNATES = {
    BART: ["AC Transit All Nighter buses and Muni Owl routes cover BART's main corridors overnight.", "https://www.actransit.org/allnighter"],
    CT: ["SamTrans ECR runs along El Camino Real down the Peninsula; VTA buses continue into San José.", "https://www.samtrans.com/"],
    AMTK: ["Amtrak Thruway buses link some Capitol Corridor stations when trains aren't running.", "https://www.capitolcorridor.org/"],
    ACE: ["ACE runs weekday commute trains only; local buses (VTA, Wheels, San Joaquin RTD) serve its stations at other times.", "https://acerail.com/"],
    SMART: ["Golden Gate Transit route 101 runs the same Sonoma–Marin corridor.", "https://www.goldengate.org/bus/"],
    VTA: ["VTA buses run alongside much of the light rail, including all-night route 22 on El Camino Real.", "https://www.vta.org/"],
    MUNI: ["Muni Owl buses replace the trains overnight: L Owl, N Owl and 91 Owl.", "https://www.sfmta.com/getting-around/muni/owl-service"],
    SFBF: ["BART and AC Transit Transbay buses connect the East Bay and San Francisco.", "https://www.actransit.org/"],
    GGF: ["Golden Gate Transit buses connect Marin with San Francisco.", "https://www.goldengate.org/bus/"],
  };
  function renderLive() {
    const box = $("liveBlock"), AGS = ["BART", ...OTHER];
    svg.classList.toggle("live", state.live);
    for (const ag of AGS) svg.classList.remove("oos-" + ag);
    for (const e of Object.values(lineEls)) e.classList.remove("oos");
    for (const g of segG.values()) g.classList.remove("oos");
    if (!state.live) { box.hidden = true; return; }
    const t = toMin(state.time), { running, next } = PL.runningAt(state.date, t);
    const keyOf = (i) => {
      const [ag, short] = TR.routes[i];
      if (ag === "BART") { const c = short.split("-")[0].toLowerCase(); return "BART:" + (c === "grey" ? "oak" : c); }
      return ag === "VTA" || ag === "MUNI" ? `${ag}:${short.trim()}` : ag;
    };
    const live = new Set(), nextOf = new Map(), known = new Set();
    TR.routes.forEach((r, i) => {
      const k = keyOf(i); known.add(k);
      if (running.has(i)) live.add(k);
      if (next.has(i)) nextOf.set(k, Math.min(nextOf.get(k) ?? Infinity, next.get(i)));
    });
    const agLive = (ag) => [...live].some((k) => k === ag || k.startsWith(ag + ":"));
    for (const ag of AGS) if (!agLive(ag)) svg.classList.add("oos-" + ag);
    for (const [name, e] of Object.entries(lineEls)) e.classList.toggle("oos", !live.has("BART:" + name));
    for (const [key, s] of oSeg) {
      const ag = agencyOf(s.a), g = segG.get(key);
      if (g && (ag === "VTA" || ag === "MUNI")) g.classList.toggle("oos", !s.lines.some((l) => live.has(`${ag}:${l}`)));
    }
    // The panel: each service (or line) that isn't running, when it next runs, and what to take instead.
    const when = (k) => (nextOf.has(k) ? `next at ${clock(nextOf.get(k))}` : "not again today");
    const rows = [];
    for (const ag of AGS) {
      if (ag === "MUNI" && !svg.classList.contains("muni-on")) continue;
      const lines = [...known].filter((k) => k.startsWith(ag + ":"));
      const off = lines.length ? lines.filter((k) => !live.has(k)) : agLive(ag) ? [] : [ag];
      if (!off.length) continue;
      const all = !agLive(ag), name = SYSTEM[ag].name;
      const detail = lines.length && !all
        ? off.map((k) => { const l = k.split(":")[1]; return `${esc(ag === "BART" ? LINE_STYLE[l]?.name || l : ag === "MUNI" ? l : l)} (${when(k)})`; }).join(", ")
        : when(off[0] === ag ? ag : off.reduce((a, b) => ((nextOf.get(a) ?? Infinity) <= (nextOf.get(b) ?? Infinity) ? a : b)));
      const [tip, url] = ALTERNATES[ag] || [];
      rows.push(`<li><b>${esc(name)}</b>${all ? " isn't running" : ": not running on"} · ${detail}${all && tip ? `<div class="alt">Instead: ${esc(tip)} <a href="${url}" target="_blank" rel="noopener">More</a></div>` : ""}</li>`);
    }
    $("liveInfo").innerHTML = rows.length
      ? `<ul class="live-list">${rows.join("")}</ul><p class="note">Faded on the map. As of ${clock(t)} on the date above. Alternatives are general suggestions; check each operator for times.</p>`
      : `<p class="note">Everything on the map is running at ${clock(t)}.</p>`;
    box.hidden = false;
  }
  function addStop(id) {
    if (state.stops[state.stops.length - 1] === id) return;
    state.stops.push(id);
    render();
  }

  // ---------- Events ----------
  const stationFrom = (e) => e.target.closest?.(".station, .ostation");
  svg.addEventListener("click", (e) => { if (dragMoved > 4) return; const g = stationFrom(e); if (g) addStop(g.dataset.id); });
  svg.addEventListener("keydown", (e) => {
    const g = stationFrom(e), row = e.target.closest?.(".lrow");
    if ((e.key === "Enter" || e.key === " ") && (g || row)) { e.preventDefault(); g ? addStop(g.dataset.id) : togglePin(row.dataset.sys || "line:" + row.dataset.line); }
  });
  svg.addEventListener("pointermove", (e) => {
    lastPt.x = e.clientX; lastPt.y = e.clientY;
    if (pointers.size && dragMoved > 4) return;
    const g = stationFrom(e);
    if (g) { if (hovered !== g.dataset.id) showTip(g.dataset.id); return; }
    if (!tooltip.hidden) hideTip();
    const line = e.target.closest?.(".ohit, .lrow");
    let sys = line ? line.dataset.sys || "line:" + line.dataset.line : null;
    if (sys === "MUNI" && !svg.classList.contains("muni-on")) sys = null;
    if (!state.pinned.size && sys !== state.hoverSys) { state.hoverSys = sys; applyFocus(); }
  });
  svg.addEventListener("pointerleave", hideTip);
  svg.addEventListener("click", (e) => { const row = e.target.closest?.(".lrow"); if (row) togglePin(row.dataset.sys || "line:" + row.dataset.line); });
  // Legend HUD: same behaviour as the map's own rows, plus collapsing.
  legendSvg.addEventListener("click", (e) => {
    const k = e.target.closest?.(".krow"); if (k) return setKeyFilter(k.dataset.key);
    const row = e.target.closest?.(".lrow"); if (row) togglePin(row.dataset.sys || "line:" + row.dataset.line);
  });
  legendSvg.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const k = e.target.closest?.(".krow"), row = e.target.closest?.(".lrow");
    if (k || row) { e.preventDefault(); k ? setKeyFilter(k.dataset.key) : togglePin(row.dataset.sys || "line:" + row.dataset.line); }
  });
  legendSvg.addEventListener("pointermove", (e) => {
    const row = e.target.closest?.(".lrow:not(.krow)");
    let sys = row ? row.dataset.sys || "line:" + row.dataset.line : null;
    if (sys === "MUNI" && !svg.classList.contains("muni-on")) sys = null;
    if (!state.pinned.size && sys !== state.hoverSys) { state.hoverSys = sys; applyFocus(); }
  });
  legendSvg.addEventListener("pointerleave", () => { if (!state.pinned.size && state.hoverSys) { state.hoverSys = null; applyFocus(); } });
  function togglePin(sys) {
    if (sys === "MUNI") { // Muni is off the map unless switched on here
      const on = svg.classList.toggle("muni-on");
      legendSvg.classList.toggle("muni-on", on);
      state.pinned.delete("MUNI"); // shown alongside everything else, not as a focus
      state.hoverSys = null; applyFocus();
      return;
    }
    state.pinned.has(sys) ? state.pinned.delete(sys) : state.pinned.add(sys);
    state.hoverSys = null; applyFocus();
  }
  svg.addEventListener("focusin", (e) => { const g = stationFrom(e); if (g && g.matches(":focus-visible")) showTip(g.dataset.id); });
  svg.addEventListener("focusout", hideTip);

  $("stops").addEventListener("change", (e) => {
    const i = Number(e.target.dataset.i);
    if (e.target.value) state.stops[i] = e.target.value; else state.stops.splice(i, 1);
    state.stops = state.stops.filter(Boolean);
    render();
  });
  $("stops").addEventListener("click", (e) => { const b = e.target.closest("[data-remove]"); if (b) { state.stops.splice(Number(b.dataset.remove), 1); render(); } });
  let dragFrom = null;
  $("stops").addEventListener("dragstart", (e) => {
    const li = e.target.closest("li"); if (!li) return;
    dragFrom = +li.dataset.i; li.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(dragFrom));
  });
  $("stops").addEventListener("dragover", (e) => {
    const li = e.target.closest("li"); if (dragFrom == null || !li) return;
    e.preventDefault();
    $("stops").querySelectorAll(".drop").forEach((x) => x.classList.remove("drop"));
    li.classList.add("drop");
  });
  $("stops").addEventListener("drop", (e) => {
    const li = e.target.closest("li"); if (dragFrom == null || !li) return;
    e.preventDefault();
    const to = +li.dataset.i, list = state.stops.slice();
    while (list.length < $("stops").children.length) list.push("");
    const [m] = list.splice(dragFrom, 1); list.splice(to, 0, m);
    state.stops = list.filter(Boolean); dragFrom = null; state.pick = {}; render();
  });
  $("stops").addEventListener("dragend", () => { dragFrom = null; $("stops").querySelectorAll(".dragging,.drop").forEach((x) => x.classList.remove("dragging", "drop")); });
  $("addStop").onclick = () => {
    if (state.stops.length < 2) { $("stops").querySelector("select:not([value]), select")?.focus(); return; }
    renderStops();
    const li = document.createElement("li");
    const n = state.stops.length;
    li.innerHTML = `<span class="grip" aria-hidden="true">⋮⋮</span><span class="tag">${String.fromCharCode(65 + n)}</span><select data-i="${n}" aria-label="Stop"><option value="">Add stop</option>${stationOptions}</select>`;
    $("stops").appendChild(li);
    li.querySelector("select").focus();
  };
  $("reverseBtn").onclick = () => { state.stops.reverse(); state.pick = {}; render(); };
  $("clearBtn").onclick = () => { state.stops = []; state.pick = {}; state.pages = {}; render(); };
  $("results").addEventListener("click", (e) => {
    const pg = e.target.closest("[data-page]");
    if (pg) {
      const p = plans[+pg.dataset.p], stack = (state.pages[p.key] ||= []);
      if (pg.dataset.page === "next" && p.options.length) stack.push(p.options[p.options.length - 1].dep + 1);
      else if (pg.dataset.page === "prev") stack.pop();
      state.pick[p.key] = 0;
      render();
      return;
    }
    const b = e.target.closest(".opt");
    if (!b) return;
    state.pick[plans[+b.dataset.p].key] = +b.dataset.o;
    render();
  });
  const bind = (id, key) => $(id).addEventListener("change", (e) => {
    state[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (id === "roundTrip") $("returnTime").disabled = !state.roundTrip;
    state.pick = {}; state.pages = {}; render();
  });
  bind("rider", "rider"); bind("roundTrip", "roundTrip"); bind("date", "date"); bind("time", "time"); bind("when", "when"); bind("returnTime", "ret"); bind("liveOnly", "live"); bind("useBuses", "buses");
  for (const k of ["perWeek", "rate", "cadence", "untilYear"]) $(k).addEventListener("input", () => { renderProjection(); writeHash(); });
  window.addEventListener("hashchange", () => { readHash(); syncInputs(); render(); });
  for (const id of ["time", "returnTime"]) {
    const sel = $(id);
    let html = "";
    for (let m = 0; m < 1440; m += 15) html += `<option value="${pad(Math.floor(m / 60))}:${pad(m % 60)}">${clock(m)}</option>`;
    sel.innerHTML = html;
  }
  function syncInputs() {
    $("rider").value = state.rider; $("roundTrip").checked = state.roundTrip; $("returnTime").disabled = !state.roundTrip;
    $("liveOnly").checked = state.live; $("useBuses").checked = state.buses;
    $("date").value = state.date; $("time").value = state.time; $("when").value = state.when; $("returnTime").value = state.ret;
  }

  $("feedInfo").innerHTML = Object.entries(TR.feeds).map(([k, f]) => `<a href="${esc(f.url)}">${esc(SYSTEM[k].name)}</a>`).join(", ");
  $("busInfo").innerHTML = Object.entries(PL.busOps).map(([k, f]) => `<a href="${esc(f.url)}">${esc(f.name)}</a>`).join(", ");

  const themeBtn = $("themeToggle") || document.createElement("button");
  const setThemeLabel = () => { themeBtn.textContent = document.documentElement.classList.contains("dark") ? "☀ Light" : "☾ Dark"; };
  themeBtn.onclick = () => {
    const dark = document.documentElement.classList.toggle("dark");
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (e) {}
    setThemeLabel();
  };
  setThemeLabel();

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register("sw.js").catch(() => {});

  sampleLines();
  drawFareMarks();
  bartLinePts();
  placeOtherLabels();
  // Terminus badges, like BART's: a coloured square with the line's letter at the end of each rail line.
  {
    terminusRows.length = 0;
    const SHORT = { CT: "CT", AMTK: "CC", ACE: "ACE", SMART: "SM" };
    const longest = new Map(); // line key -> its longest run
    for (const p of TR.patterns) {
      const [ag, short] = TR.routes[p.r];
      if (!(ag in SHORT) && ag !== "VTA" && ag !== "MUNI") continue;
      if (ag === "VTA" && !VTA_LINES.includes(short.trim())) continue;
      const key = `${ag}:${short.trim()}`; // each service's longest run (Caltrain's South County trains end at Gilroy)
      if (!longest.has(key) || p.s.length > longest.get(key).length) longest.set(key, p.s.map((i) => TR.stations[i][0]));
    }
    const byStation = new Map();
    for (const [key, seq] of longest) {
      const [ag, line] = key.split(":");
      const color = ag === "VTA" ? VTA_COLORS[line] : ag === "MUNI" ? MUNI_COLORS[line] : SYSTEM[ag].color;
      const letter = ag === "VTA" ? line[0] : ag === "MUNI" ? line : SHORT[ag];
      const lineKey = ag === "VTA" || ag === "MUNI" ? line : ag;
      for (const [end, next] of [[seq[0], seq[1]], [seq[seq.length - 1], seq[seq.length - 2]]]) {
        const id = sel(end);
        if (!stationEls[id] || !OV.pos[end] || !OV.pos[next]) continue;
        (byStation.get(id) || byStation.set(id, []).get(id)).push({ ag, line: lineKey, color, letter, end, next });
      }
    }
    for (const [id, list] of byStation) {
      const s = stationEls[id], seen = new Set(), [x, y] = [s.x, s.y];
      // Point the row of badges away from the line, past the end of the track.
      const a = OV.pos[list[0].end], b = OV.pos[list[0].next], [ux, uy] = unit(a[0] - b[0], a[1] - b[1]);
      // Each system's logo, then its line letters (VTA, Muni), in one row like the tooltips.
      const items = [], logoDone = new Set();
      for (const t of list) {
        if (seen.has(t.ag + t.line)) continue; seen.add(t.ag + t.line);
        if (t.ag === "VTA" && ((t.line === "Green Line" && /old-ironsides/.test(t.end)) || (t.line === "Blue Line" && /baypointe/.test(t.end)))) continue; // ends that sit on the Orange Line
        if (t.ag === "CT" && !/^CT:(san-francisco|gilroy)$/.test(t.end)) continue; // Caltrain's ends are San Francisco and Gilroy
        if (t.ag === "SMART" && /larkspur/.test(t.end)) continue; // only Windsor is marked
        if (LOGO[t.ag] && !logoDone.has(t.ag)) { logoDone.add(t.ag); items.push({ ...t, logo: true }); }
        if (t.ag === "VTA" || t.ag === "MUNI" || !LOGO[t.ag]) items.push(t);
      }
      if (!items.length) continue;
      const size = items.every((t) => t.ag === "MUNI") ? 28 : 42; // BART's own terminal squares are 42 across; Muni's crowded ends stay smaller
      const widthOf = (t) => (t.logo ? size * (LOGO[t.ag].wide ? LOGO[t.ag].wide * 0.55 : 1) : size); // letter tiles are square (ACE too)
      const W = items.reduce((sum, t) => sum + widthOf(t), 0); // logo and line letters touch, as one merged block like BART's
      // A diagonal end gets its row turned across the line, as BART does at Richmond and Millbrae (the VTA Orange Line keeps its row level).
      const diagonal = Math.abs(ux) > 0.38 && Math.abs(ux) < 0.92 && !list.some((t) => t.ag === "VTA" && t.line === "Orange Line");
      const [px, py] = uy < 0 ? [-uy, ux] : [uy, -ux];
      const angle = diagonal ? Math.round((Math.atan2(py, px) * 180) / Math.PI / 45) * 45 : 0;
      // Past the end of the track: along the line by the gap, plus half the row when the line runs sideways.
      const gap = (CX[id] ? 30 : 18) + (!diagonal && Math.abs(ux) > 0.9 ? W / 2 : size / 2);
      const row = el("g", { class: "terminus-row", transform: `translate(${(x + ux * gap).toFixed(1)} ${(y + uy * gap).toFixed(1)})${angle ? ` rotate(${angle})` : ""}` }, s.g);
      terminusRows.push({ id, row, ags: new Set(items.map((t) => t.ag)) });
      const sw = size * 0.11; // border as heavy as BART's
      let left = -W / 2;
      items.forEach((t) => {
        const w = widthOf(t), cx = left + w / 2, cy = 0; left += w;
        const g = el("g", { class: "terminus" + (t.ag === "MUNI" ? " sys-MUNI" : "") }, row);
        const box = { x: cx - w / 2 + sw / 2, y: cy - size / 2 + sw / 2, width: w - sw, height: size - sw, rx: 3, "stroke-width": sw };
        if (t.logo) {
          const L = LOGO[t.ag], inv = !!L.invert;
          el("rect", { ...box, fill: inv ? SYSTEM[t.ag].color : "#ffffff", stroke: inv ? darker(SYSTEM[t.ag].color) : "#b8bec4" }, g);
          const pad = inv ? size * 0.2 : size * 0.14;
          el("image", { href: L.src, x: cx - w / 2 + pad, y: cy - size / 2 + pad, width: w - 2 * pad, height: size - 2 * pad, class: inv ? "inv" : "" }, g);
          return;
        }
        el("rect", { ...box, fill: t.color, stroke: darker(t.color) }, g);
        const fs = size * (t.letter.length > 2 ? 0.4 : t.letter.length > 1 ? 0.46 : 0.6), squeeze = t.letter.length > 2; // ACE: squeezed to fit, like the tooltips
        txt(g, { x: cx, y: cy + fs * 0.36, "font-size": fs, "font-weight": 700, "text-anchor": "middle", fill: "#fff", ...(squeeze ? { textLength: w * 0.66, lengthAdjust: "spacingAndGlyphs" } : {}) }, t.letter);
      });
    }
  }
  goHome(); requestAnimationFrame(goHome); // once the legend and panels have their final size
  // Caltrain: Limited stops are italic; Express stops are slightly bold.
  {
    const served = (name) => new Set(TR.patterns.filter((p) => TR.routes[p.r][0] === "CT" && TR.routes[p.r][1] === name).flatMap((p) => p.s.map((i) => TR.stations[i][0])));
    const lim = served("Limited"), exp = served("Express");
    for (const [id, s] of Object.entries(stationEls)) {
      const ms = members(id);
      const isExp = ms.some((m) => exp.has(m)), isLim = isExp || ms.some((m) => lim.has(m));
      if (isLim) for (const t of s.labels) if (t.tagName === "text" && !t.classList.contains("aside")) t.classList.add(isExp ? "ct-express" : "ct-limited");
    }
  }
  const withBase = (e, t) => {
    if (e.dataset.base === undefined) e.dataset.base = e.getAttribute("transform") || "";
    e.setAttribute("transform", `${t} ${e.dataset.base}`.trim());
  };
  function attachedTo(id, s) {
    if (s.attached) return s.attached;
    const out = [...s.g.querySelectorAll("rect.hit"), ...[...s.g.children].filter((c) => c.tagName === "g" && c.classList.contains("olabel"))];
    if (s.bart) {
      // Icons that sit right against the name, and icons right against those (e.g. P then a rail icon).
      const set = s.labels.filter((t) => t.tagName === "text").map((t) => t.getBBox());
      const baseShift = (e) => { // the icon's own placement, ignoring any layout-editor nudge
        const t = e.dataset.base !== undefined ? e.dataset.base : e.getAttribute("transform") || "";
        const mt = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/.exec(t); return mt ? [+mt[1], +mt[2]] : [0, 0];
      };
      const cands = decorEls.filter((e) => e.tagName === "path" && !e.classList.contains("tick")).map((e) => {
        const b = e.getBBox(), [dx, dy] = baseShift(e); return { e, x: b.x + dx, y: b.y + dy, w: b.width, h: b.height };
      }).filter((c) => c.w < 60 && c.h < 60);
      const touches = (c, b) => {
        const gapX = Math.max(b.x - (c.x + c.w), c.x - (b.x + b.width)), overlapY = Math.min(c.y + c.h, b.y + b.height) - Math.max(c.y, b.y);
        return gapX <= 14 && overlapY >= Math.min(c.h, b.height) * 0.4;
      };
      const taken = new Set();
      for (let grew = true, n = 0; grew && n < 6; n++) {
        grew = false;
        for (const c of cands) if (!taken.has(c) && set.some((b) => touches(c, b))) { taken.add(c); set.push({ x: c.x, y: c.y, width: c.w, height: c.h }); grew = true; }
      }
      for (const c of taken) out.push(c.e);
    }
    return (s.attached = out);
  }
  const tickEls = {};
  for (const [id, s] of Object.entries(stationEls)) {
    const list = s.bart ? (stationDecor[s.bart] || []).filter((e) => e.classList.contains("tick")) : s.tick ? [s.tick] : [];
    list.forEach((e) => { e.dataset.tid = id; });
    if (list.length) tickEls[id] = list;
  }
  // The layout editor is for local development only (localhost or a file:// page), never the published site.
  // ---------- Map key filters: rail connections, light rail connections, parking ----------
  const shapeSig = (d) => {
    const n = (d.match(/-?[\d.]+/g) || []).map(Number), xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0 || 1;
    return n.length + ":" + n.map((v, i) => Math.round(((v - (i % 2 ? y0 : x0)) / w) * 20)).join(",");
  };
  const parkingShapes = (() => {
    const of = (k) => new Set(MAP.keyIcons[k].parts.map((p) => shapeSig(p.d)));
    const P = of("parking"), R = of("rail"), L = of("light");
    return new Set([...P].filter((x) => !R.has(x) && !L.has(x)));
  })();
  const HEAVY = ["CT", "AMTK", "ACE", "SMART"], LIGHT = ["VTA", "MUNI"];
  function keyMatches(kind) {
    const out = new Set(), park = new Set(OV.parking || []);
    for (const [id, s] of Object.entries(stationEls)) {
      const sy = new Set(members(id).map(agencyOf));
      if (kind === "rail" && sy.size > 1 && HEAVY.some((x) => sy.has(x))) out.add(id);
      if (kind === "light" && sy.size > 1 && LIGHT.some((x) => sy.has(x))) out.add(id);
      if (kind === "parking" && (members(id).some((m) => park.has(m)) ||
        (s.bart && attachedTo(id, s).some((e) => e.tagName === "path" && parkingShapes.has(shapeSig(e.getAttribute("d") || "")))))) out.add(id);
    }
    return out;
  }
  let keyFilter = null;
  function setKeyFilter(kind) {
    keyFilter = keyFilter === kind ? null : kind;
    const on = keyFilter ? keyMatches(keyFilter) : new Set();
    svg.classList.toggle("kfilter", !!keyFilter);
    for (const [id, s] of Object.entries(stationEls)) s.g.classList.toggle("kf-on", on.has(id));
    svg.querySelectorAll(".krow").forEach((r) => r.classList.toggle("on", r.dataset.key === keyFilter));
  }
  svg.addEventListener("click", (e) => { const r = e.target.closest?.(".krow"); if (r) { e.stopPropagation(); setKeyFilter(r.dataset.key); } });
  svg.addEventListener("keydown", (e) => { const r = e.target.closest?.(".krow"); if (r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setKeyFilter(r.dataset.key); } });

  const isLocal = location.protocol === "file:" || ["localhost", "127.0.0.1", "[::1]", ""].includes(location.hostname);
  const editMode = isLocal && (/(^|[#&])edit\b/.test(location.hash) || new URLSearchParams(location.search).has("edit"));
  applyLayoutOverrides();
  readHash();
  syncInputs();
  render();

  // ---------- Layout overrides & editor ----------
  function layoutDraft() { try { return JSON.parse(localStorage.getItem("layoutDraft") || "{}"); } catch (e) { return {}; } }
  function currentLayout() {
    const base = window.LAYOUT_OVERRIDES || {}, d = layoutDraft();
    return { labels: { ...(base.labels || {}), ...(d.labels || {}) }, paths: { ...(base.paths || {}), ...(d.paths || {}) },
      ticks: { ...(base.ticks || {}), ...(d.ticks || {}) }, regions: { ...(base.regions || {}), ...(d.regions || {}) }, ...(d.legend || base.legend ? { legend: d.legend || base.legend } : {}) };
  }
  function applyLayoutOverrides() {
    applyRegionOffsets();
    const { labels: L, ticks: TK } = currentLayout();
    for (const [id, s] of Object.entries(stationEls)) {
      const o = L[id] || { dx: 0, dy: 0 }, tr = `translate(${o.dx} ${o.dy})`;
      for (const t of s.labels) withBase(t, tr);
      for (const e of attachedTo(id, s)) withBase(e, tr);
      const k = TK[id] || { dx: 0, dy: 0, rot: 0, len: 1 };
      for (const e of tickEls[id] || []) {
        if (e.tagName === "line") {
          if (e.dataset.x1 === undefined) for (const a of ["x1", "y1", "x2", "y2"]) e.dataset[a] = e.getAttribute(a);
          const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map((a) => +e.dataset[a]), mx = (x1 + x2) / 2, my = (y1 + y2) / 2, f = k.len || 1;
          e.setAttribute("x1", mx + (x1 - mx) * f); e.setAttribute("y1", my + (y1 - my) * f);
          e.setAttribute("x2", mx + (x2 - mx) * f); e.setAttribute("y2", my + (y2 - my) * f);
        }
        withBase(e, `translate(${k.dx || 0} ${k.dy || 0}) rotate(${k.rot || 0} ${s.x} ${s.y})`);
      }
    }
  }
  if (editMode) startEditor();
  function startEditor() {
    const box = document.createElement("div");
    box.className = "layout-editor";
    box.innerHTML = `<b>Layout editor</b><span><b>Labels:</b> drag them (icons and outline move along); arrow keys nudge, Shift for 10.<br><b>Ticks:</b> drag or arrow keys to move, [ ] to rotate 15° (Shift: 5°), - = to shorten or lengthen.<br><b>Paths:</b> click a non-BART line, drag its handles, double-click to add a bend, Shift-click to remove one.<br><b>Area names</b> (Marin, Sonoma…): drag them; arrow keys nudge.</span>
      <div><button type="button" data-a="copy">Copy JSON</button> <button type="button" data-a="reset">Reset drafts</button></div><textarea readonly></textarea>`;
    document.querySelector(".map-wrap").appendChild(box);
    const out = box.querySelector("textarea");
    const show = () => { out.value = "window.LAYOUT_OVERRIDES = " + JSON.stringify(currentLayout(), null, 1) + ";"; };
    show();
    svg.classList.add("editing");
    let drag = null, last = null; // last = { kind: "labels" | "ticks", id }
    const get = (kind, id) => ({ dx: 0, dy: 0, ...(kind === "ticks" ? { rot: 0, len: 1 } : {}), ...(currentLayout()[kind][id] || {}) });
    const save = (kind, id, o) => { const d = layoutDraft(); (d[kind] ||= {})[id] = o; try { localStorage.setItem("layoutDraft", JSON.stringify(d)); } catch (e) {} applyLayoutOverrides(); show(); };
    let regDrag = null;
    svg.addEventListener("pointerdown", (e) => {
      const t = e.target.closest?.("[data-region]");
      if (!t) return;
      e.stopPropagation(); e.preventDefault();
      const id = t.dataset.region;
      regDrag = { id, sx: e.clientX, sy: e.clientY, o: { dx: 0, dy: 0, ...(currentLayout().regions[id] || {}) } }; last = { kind: "regions", id };
      svg.setPointerCapture(e.pointerId);
    }, true);
    svg.addEventListener("pointermove", (e) => {
      if (!regDrag) return;
      e.stopPropagation();
      const r = svg.getBoundingClientRect(), k = Math.max(view.w / r.width, view.h / r.height);
      save("regions", regDrag.id, { dx: Math.round(regDrag.o.dx + (e.clientX - regDrag.sx) * k), dy: Math.round(regDrag.o.dy + (e.clientY - regDrag.sy) * k) });
    }, true);
    svg.addEventListener("pointerup", (e) => { if (regDrag) { e.stopPropagation(); dragMoved = 99; regDrag = null; } }, true);
    // Drag the legend by its boxes (not its clickable rows).
    let legDrag = null;
    svg.addEventListener("pointerdown", (e) => {
      const lg = e.target.closest?.(".legend-root");
      if (!lg || e.target.closest(".lrow")) return;
      e.stopPropagation(); e.preventDefault();
      const cur = { x: 2650, y: 380, s: 0.9, ...(currentLayout().legend || {}) };
      legDrag = { sx: e.clientX, sy: e.clientY, cur, el: lg };
      svg.setPointerCapture(e.pointerId);
    }, true);
    svg.addEventListener("pointermove", (e) => {
      if (!legDrag) return;
      e.stopPropagation();
      const r = svg.getBoundingClientRect(), k = Math.max(view.w / r.width, view.h / r.height);
      const p = { ...legDrag.cur, x: Math.round(legDrag.cur.x + (e.clientX - legDrag.sx) * k), y: Math.round(legDrag.cur.y + (e.clientY - legDrag.sy) * k) };
      legDrag.el.setAttribute("transform", `translate(${p.x} ${p.y}) scale(${p.s})`);
      legDrag.p = p;
    }, true);
    svg.addEventListener("pointerup", (e) => {
      if (!legDrag) return;
      e.stopPropagation(); dragMoved = 99;
      if (legDrag.p) { const d = layoutDraft(); d.legend = legDrag.p; try { localStorage.setItem("layoutDraft", JSON.stringify(d)); } catch (err) {} show(); }
      legDrag = null;
    }, true);
    svg.addEventListener("pointerdown", (e) => {
      const tick = e.target.closest?.("[data-tid]");
      const t = !tick && e.target.closest?.("text.label, text.olabel");
      const g = t && t.closest(".station, .ostation");
      const kind = tick ? "ticks" : g ? "labels" : null;
      if (!kind) return;
      e.stopPropagation(); e.preventDefault();
      const id = tick ? tick.dataset.tid : g.dataset.id;
      drag = { kind, id, sx: e.clientX, sy: e.clientY, o: get(kind, id) }; last = { kind, id };
      svg.setPointerCapture(e.pointerId);
    }, true);
    svg.addEventListener("pointermove", (e) => {
      if (!drag) return;
      e.stopPropagation();
      const r = svg.getBoundingClientRect(), k = Math.max(view.w / r.width, view.h / r.height);
      save(drag.kind, drag.id, { ...drag.o, dx: Math.round(drag.o.dx + (e.clientX - drag.sx) * k), dy: Math.round(drag.o.dy + (e.clientY - drag.sy) * k) });
    }, true);
    svg.addEventListener("pointerup", (e) => { if (drag) { e.stopPropagation(); drag = null; dragMoved = 99; } }, true);
    const handles = el("g", { class: "path-handles" }, root);
    let segSel = null, hDrag = null;
    const toMap = (e) => clientToSvg(e.clientX, e.clientY);
    const savePath = (key) => {
      const d = layoutDraft(); (d.paths ||= {})[key] = oSeg.get(key).via.map((p) => p.map((v) => Math.round(v)));
      try { localStorage.setItem("layoutDraft", JSON.stringify(d)); } catch (err) {}
      show();
    };
    function showHandles() {
      handles.replaceChildren();
      if (!segSel) return;
      const s = oSeg.get(segSel);
      el("path", { class: "path-sel", d: pathD(s.pts) }, handles);
      (s.via || []).forEach((p, i) => el("circle", { class: "path-handle", cx: p[0], cy: p[1], r: 11, "data-i": i }, handles));
    }
    function updateSeg(key, via) { setVia(oSeg.get(key), via); drawSegment(key); drawFerries(); showHandles(); }
    svg.addEventListener("pointerdown", (e) => {
      const h = e.target.closest?.(".path-handle");
      if (h) {
        e.stopPropagation(); e.preventDefault();
        const s = oSeg.get(segSel), i = +h.dataset.i;
        if (e.shiftKey) { const v = s.via.slice(); v.splice(i, 1); updateSeg(segSel, v); savePath(segSel); return; }
        hDrag = i; svg.setPointerCapture(e.pointerId);
        return;
      }
      const hit = e.target.closest?.(".ohit");
      if (hit) { segSel = hit.parentNode.dataset.seg; if (!oSeg.get(segSel).via) oSeg.get(segSel).via = []; showHandles(); }
    }, true);
    svg.addEventListener("pointermove", (e) => {
      if (hDrag == null) return;
      e.stopPropagation();
      const p = toMap(e), v = oSeg.get(segSel).via.slice();
      v[hDrag] = [p.x, p.y];
      updateSeg(segSel, v);
    }, true);
    svg.addEventListener("pointerup", (e) => { if (hDrag != null) { e.stopPropagation(); hDrag = null; dragMoved = 99; savePath(segSel); } }, true);
    svg.addEventListener("dblclick", (e) => {
      if (!segSel || !e.target.closest?.(".ohit, .path-sel")) return;
      e.preventDefault();
      const s = oSeg.get(segSel), p = toMap(e), chain = [OV.pos[s.a], ...s.via, OV.pos[s.b]];
      let best = 0, bd = Infinity;
      for (let i = 1; i < chain.length; i++) {
        const [a, b] = [chain[i - 1], chain[i]], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / L));
        const d = Math.hypot(p.x - a[0] - t * dx, p.y - a[1] - t * dy);
        if (d < bd) { bd = d; best = i - 1; }
      }
      const v = s.via.slice(); v.splice(best, 0, [p.x, p.y]);
      updateSeg(segSel, v); savePath(segSel);
    });
    document.addEventListener("keydown", (e) => {
      if (!last || e.target.closest?.("input, select, textarea")) return;
      const o = get(last.kind, last.id), n = e.shiftKey ? 10 : 2;
      if (e.key === "ArrowLeft") o.dx -= n; else if (e.key === "ArrowRight") o.dx += n;
      else if (e.key === "ArrowUp") o.dy -= n; else if (e.key === "ArrowDown") o.dy += n;
      else if (last.kind === "ticks" && (e.key === "[" || e.key === "{")) o.rot = (o.rot || 0) - (e.shiftKey ? 5 : 15);
      else if (last.kind === "ticks" && (e.key === "]" || e.key === "}")) o.rot = (o.rot || 0) + (e.shiftKey ? 5 : 15);
      else if (last.kind === "ticks" && (e.key === "-" || e.key === "_")) o.len = Math.max(0.2, Math.round(((o.len || 1) - 0.1) * 10) / 10);
      else if (last.kind === "ticks" && (e.key === "=" || e.key === "+")) o.len = Math.round(((o.len || 1) + 0.1) * 10) / 10;
      else return;
      e.preventDefault();
      save(last.kind, last.id, o);
    });
    box.addEventListener("click", (e) => {
      const a = e.target.dataset.a;
      if (a === "copy") { out.select(); navigator.clipboard?.writeText(out.value); }
      if (a === "reset" && confirm("Discard all draft layout edits?")) { try { localStorage.removeItem("layoutDraft"); } catch (err) {} location.reload(); }
    });
  }
})();
