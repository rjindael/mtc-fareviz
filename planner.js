/* Multi-system trip planner: timetables from transit.js, BART fares from data.js.
 * Planner.plan(from, to, { date: "YYYY-MM-DD", time: minutes, arriveBy, rider }) returns itineraries
 * with timed legs and a fare for each operator. Times are minutes after midnight of the chosen date. */
(function (root) {
  "use strict";
  const T = root.TRANSIT, B = root.BART_DATA;
  const ST = T.stations.map(([id, name, lat, lon, agency, zone]) => ({ id, name, lat, lon, agency, zone }));
  const IX = Object.fromEntries(ST.map((s, i) => [s.id, i]));
  const ROUTES = T.routes.map(([agency, short, long, color]) => ({ agency, short, long, color }));
  const PATS = T.patterns;

  const atStation = ST.map(() => []);
  PATS.forEach((p, pi) => p.s.forEach((s, i) => atStation[s].push([pi, i])));
  const walks = ST.map(() => []);
  for (const [a, b, m] of T.walks) { walks[a].push([b, m]); walks[b].push([a, m]); }

  // ---------- Service calendar ----------
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
  function activeServices(dateStr) {
    const d = new Date(dateStr + "T12:00:00Z"), key = ymd(d), dow = (d.getUTCDay() + 6) % 7;
    return T.services.map(([start, end, mask, add, remove]) =>
      add.includes(key) || (!remove.includes(key) && key >= start && key <= end && (mask >> dow) & 1));
  }
  const dayCache = {};
  function tripsFor(dateStr) {
    if (dayCache[dateStr]) return dayCache[dateStr];
    const today = activeServices(dateStr);
    const prev = new Date(dateStr + "T12:00:00Z"); prev.setUTCDate(prev.getUTCDate() - 1);
    const yesterday = activeServices(prev.toISOString().slice(0, 10));
    const out = PATS.map((p) => {
      const list = [];
      for (const [svc, start, oi, hi] of p.t) {
        const offs = p.o[oi], last = offs[offs.length - 1];
        if (today[svc]) list.push([start, offs, p.h[hi]]);
        if (yesterday[svc] && start + last >= 1440) list.push([start - 1440, offs, p.h[hi]]);
      }
      return list.sort((a, b) => a[0] - b[0]);
    });
    return (dayCache[dateStr] = out);
  }

  // ---------- RAPTOR (earliest arrival, by number of rides) ----------
  const ROUNDS = 5, INF = 1e9;
  function raptor(from, to, date, time) {
    const trips = tripsFor(date), n = ST.length;
    const best = new Array(n).fill(INF);
    const arr = [], par = [];
    let marked = new Set(from);
    arr.push(new Array(n).fill(INF)); par.push(new Array(n).fill(null));
    for (const f of from) { arr[0][f] = time; best[f] = time; }
    const target = () => Math.min(...to.map((t) => best[t]));
    relaxWalks(0, marked);
    for (let k = 1; k <= ROUNDS && marked.size; k++) {
      arr.push(arr[k - 1].slice()); par.push(new Array(n).fill(null));
      const queue = new Map();
      for (const s of marked) for (const [pi, i] of atStation[s]) if (!queue.has(pi) || queue.get(pi) > i) queue.set(pi, i);
      const next = new Set();
      for (const [pi, i0] of queue) {
        const p = PATS[pi], list = trips[pi];
        let trip = null, boardAt = -1;
        for (let i = i0; i < p.s.length; i++) {
          const s = p.s[i];
          if (trip) {
            const t = trip[0] + trip[1][2 * i];
            if (t < arr[k][s] && t < target()) {
              arr[k][s] = t; best[s] = Math.min(best[s], t);
              par[k][s] = { kind: "ride", pi, trip, from: boardAt, to: i };
              next.add(s);
            }
          }
          const ready = arr[k - 1][s];
          if (ready < INF && (!trip || ready <= trip[0] + trip[1][2 * i + 1])) {
            let found = null;
            for (const t of list) { if (t[0] + t[1][2 * i + 1] >= ready) { found = t; break; } }
            if (found && found !== trip && (!trip || found[0] + found[1][2 * i + 1] < trip[0] + trip[1][2 * i + 1])) {
              trip = found; boardAt = i;
            }
          }
        }
      }
      marked = next;
      relaxWalks(k, marked);
    }
    return { arr, par };

    function relaxWalks(k, set) {
      for (const s of [...set]) for (const [b, m] of walks[s]) {
        const t = arr[k][s] + m;
        if (t < arr[k][b]) { arr[k][b] = t; par[k][b] = { kind: "walk", from: s, minutes: m }; best[b] = Math.min(best[b], t); set.add(b); }
      }
    }
  }

  function rebuild(res, k, to) {
    const legs = [];
    let s = to;
    while (k >= 0) {
      const p = res.par[k][s];
      if (!p) { if (k === 0) break; k--; continue; }
      if (p.kind === "walk") {
        legs.unshift({ kind: "walk", from: ST[p.from].id, to: ST[s].id, dep: res.arr[k][s] - p.minutes, arr: res.arr[k][s], minutes: p.minutes });
        s = p.from;
        continue;
      }
      const pat = PATS[p.pi], r = ROUTES[pat.r], t = p.trip;
      legs.unshift({
        kind: "ride", agency: r.agency, route: r, headsign: t[2],
        from: ST[pat.s[p.from]].id, to: ST[s].id,
        dep: t[0] + t[1][2 * p.from + 1], arr: t[0] + t[1][2 * p.to],
        stops: pat.s.slice(p.from, p.to + 1).map((x) => ST[x].id),
      });
      s = pat.s[p.from];
      k--;
    }
    return legs;
  }

  function earliest(from, to, date, time) {
    const res = raptor(from, to, date, time);
    let bestK = -1, bestT = INF, bestTo = -1;
    for (let k = 0; k < res.arr.length; k++) for (const t of to) if (res.arr[k][t] < bestT - 0.5) { bestT = res.arr[k][t]; bestK = k; bestTo = t; }
    if (bestK < 0) return null;
    let legs = rebuild(res, bestK, bestTo);
    if (!legs.some((l) => l.kind === "ride")) return null;
    return legs;
  }

  // ---------- Fares ----------
  const RIDER = { adult: 0, youth: 1, senior: 2, disabled: 3, start: 4, child: 5 };
  const BART_TABLE = { adult: "adult", youth: "youth", senior: "senior", disabled: "senior", start: "start" };
  const BIX = Object.fromEntries(B.stations.map((s, i) => [s.id, i]));
  const TRANSFER_CAP = 285, TRANSFER_WINDOW = 120;
  const halfOff = (c) => Math.round(c / 2 / 5) * 5;

  function priceGroup(agency, legs, rider) {
    const first = ST[IX[legs[0].from]], last = ST[IX[legs[legs.length - 1].to]];
    let adult = null, paid = null, note = "";
    if (agency === "BART") {
      const o = BIX[first.id.slice(5)], d = BIX[last.id.slice(5)];
      adult = B.fares.adult[o][d];
      paid = rider === "child" ? 0 : B.fares[BART_TABLE[rider]][o][d];
    } else if (agency === "CT" || agency === "SMART") {
      const row = T.fares[agency].zones[first.zone + "|" + last.zone];
      if (row) {
        adult = row[0];
        const pick = { youth: row[1], senior: row[2], disabled: row[3] ?? row[2] }[rider];
        paid = rider === "adult" ? adult : rider === "child" ? 0 : pick ?? halfOff(adult);
      }
      note = agency === "CT" ? zoneNote(first.zone, last.zone) : "";
    } else if (agency === "MUNI") {
      adult = T.fares.MUNI.flat;
      paid = { adult, youth: 0, child: 0 }[rider] ?? halfOff(adult);
    } else if (agency === "VTA") {
      adult = T.fares.VTA.flat;
      paid = rider === "adult" ? adult : rider === "child" ? 0 : halfOff(adult);
    } else if (agency === "SFBF") {
      adult = 0;
      for (const l of legs) {
        const z = ST[IX[l.from]].zone;
        adult += T.fares.SFBF.zones[z] && ST[IX[l.to]].zone === z ? T.fares.SFBF.zones[z] : T.fares.SFBF.routes[l.route.short] ?? 0;
      }
      paid = rider === "adult" ? adult : rider === "child" ? 0 : halfOff(adult);
    } else if (agency === "GGF") {
      adult = 0; paid = 0;
      for (const l of legs) {
        const names = [ST[IX[l.from]].name, ST[IX[l.to]].name];
        const key = names.some((n) => /Angel/.test(n)) ? "Angel Island" : ["Larkspur", "Sausalito", "Tiburon"].find((k) => names.some((n) => n.includes(k)));
        const row = T.fares.GGF.table[key];
        if (!row) continue;
        adult += row[0];
        paid += rider === "child" ? 0 : row[{ adult: 0, youth: 1, senior: 2, disabled: 2, start: 3 }[rider]];
      }
    } else if (agency === "AMTK") {
      note = "Capitol Corridor fares vary and Clipper isn't accepted. Check capitolcorridor.org.";
    } else if (agency === "ACE") {
      note = "ACE fares depend on the stations and Clipper isn't accepted. Check acerail.com.";
    }
    return { adult, paid, note };
  }
  function zoneNote(a, b) {
    const n = Math.abs(Number(a) - Number(b)) + 1;
    return Number.isFinite(n) ? `${n} zone${n > 1 ? "s" : ""}` : "";
  }

  function fareFor(legs, rider) {
    const rides = legs.filter((l) => l.kind === "ride");
    const groups = [];
    for (const l of rides) {
      const g = groups[groups.length - 1];
      if (g && g.agency === l.agency && (l.agency === "BART" || l.agency === "CT" || l.agency === "SMART" || l.agency === "VTA" || l.agency === "MUNI")) g.legs.push(l);
      else groups.push({ agency: l.agency, legs: [l] });
    }
    const items = [];
    let total = 0, complete = true, lastTap = null;
    groups.forEach((g, i) => {
      const p = priceGroup(g.agency, g.legs, rider);
      const from = g.legs[0].from, to = g.legs[g.legs.length - 1].to;
      if (p.paid == null) { complete = false; items.push({ agency: g.agency, from, to, amount: null, note: p.note }); lastTap = null; return; }
      items.push({ agency: g.agency, from, to, amount: p.paid, adult: p.adult, note: p.note });
      total += p.paid;
      if (i > 0 && lastTap != null && g.legs[0].dep - lastTap <= TRANSFER_WINDOW && p.paid > 0) {
        const ratio = p.adult ? p.paid / p.adult : 1;
        const off = Math.min(p.paid, Math.round((TRANSFER_CAP * ratio) / 5) * 5);
        if (off > 0) { items.push({ agency: g.agency, transfer: true, amount: -off }); total -= off; }
      }
      lastTap = g.legs[0].dep;
    });
    return { total, complete, items };
  }

  // ---------- Public API ----------
  function plan(fromId, toId, opts = {}) {
    const list = (x) => (Array.isArray(x) ? x : [x]).map((id) => IX[id]).filter((i) => i != null);
    const from = list(fromId), to = list(toId);
    if (!from.length || !to.length || from.some((f) => to.includes(f))) return [];
    const date = opts.date, rider = opts.rider || "adult", want = opts.maxResults || 4;
    const out = [], seen = new Set();
    let t = opts.arriveBy ? opts.time - 240 : opts.time;
    for (let guard = 0; guard < 40 && t < opts.time + 1440; guard++) {
      const legs = earliest(from, to, date, t);
      if (!legs) break;
      const fi = legs.findIndex((l) => l.kind === "ride"), firstRide = legs[fi];
      let clock = firstRide.dep;
      for (let i = fi - 1; i >= 0; i--) { legs[i].arr = clock; legs[i].dep = clock -= legs[i].minutes; }
      const dep = legs[0].dep, arr = legs[legs.length - 1].arr;
      const key = firstRide.dep + "|" + arr;
      if (!seen.has(key)) {
        seen.add(key);
        if (!opts.arriveBy || arr <= opts.time) {
          if (out.length && out[out.length - 1].arr >= arr) out.pop();
          out.push({ dep, arr, minutes: arr - dep, transfers: legs.filter((l) => l.kind === "ride").length - 1, legs, fare: fareFor(legs, rider) });
        } else if (opts.arriveBy) break;
      }
      if (!opts.arriveBy && out.length >= want) break;
      t = dep + 1;
    }
    return opts.arriveBy ? out.slice(-want) : out;
  }

  // Which routes are running at a moment: a trip under way, or one leaving within the hour. Also each route's next departure.
  function runningAt(dateStr, minutes) {
    const trips = tripsFor(dateStr), running = new Set(), next = new Map();
    PATS.forEach((p, i) => {
      for (const [start, offs] of trips[i]) {
        const end = start + offs[offs.length - 1];
        if (start - 60 <= minutes && minutes <= end) running.add(p.r);
        if (start >= minutes && (!next.has(p.r) || start < next.get(p.r))) next.set(p.r, start);
      }
    });
    return { running, next };
  }

  const api = { stations: () => ST, station: (id) => ST[IX[id]], plan, fareFor, runningAt, feeds: T.feeds };
  root.Planner = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
