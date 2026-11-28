/* Multi-system trip planner: timetables from transit.js, BART fares from data.js.
 * Planner.plan(from, to, { date: "YYYY-MM-DD", time: minutes, arriveBy, rider, buses }) returns itineraries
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

  // ---------- Buses between stations: how often each route runs and how long it takes, not timetables ----------
  const BUS = T.bus || { ops: {}, routes: [], names: [], pats: [] };
  const BROUTES = BUS.routes.map(([agency, short, long]) => ({ agency, short, long }));
  const BUS_SLACK = 3; // buses keep time less well than trains: allow a few minutes more
  const busAt = ST.map(() => []);
  BUS.pats.forEach((p, pi) => {
    const n = p.s.length;
    p.no = new Set();
    for (let i = 0; i < (p.x || []).length; i += 2) p.no.add(p.x[i] * 64 + p.x[i + 1]); // stations a train already links
    p.fareOf = (i, j) => (Array.isArray(p.f) ? p.f[i * n - (i * (i + 1)) / 2 + (j - i - 1)] : p.f);
    p.s.forEach((s, i) => busAt[s].push([pi, i]));
  });
  const dayKind = (dateStr) => [2, 0, 0, 0, 0, 0, 1][new Date(dateStr + "T12:00:00Z").getUTCDay()]; // weekday, Saturday, Sunday
  // The first bus at or after time t from the route's first stop: [departure, minutes apart], from runs of [first, last, every].
  function nextRun(runs, t) {
    for (let i = 0; i < runs.length; i += 3) {
      const a = runs[i], b = runs[i + 1], every = runs[i + 2];
      if (b < t) continue;
      if (t <= a) return [a, every];
      return [Math.min(b, a + Math.ceil((t - a) / every) * every), every];
    }
    return null;
  }
  const kindCache = {};
  function busDays(dateStr) { // today's and yesterday's kind of day
    if (kindCache[dateStr]) return kindCache[dateStr];
    const prev = new Date(dateStr + "T12:00:00Z"); prev.setUTCDate(prev.getUTCDate() - 1);
    return (kindCache[dateStr] = [dayKind(dateStr), dayKind(prev.toISOString().slice(0, 10))]);
  }
  function busDeparture(p, days, t) {
    const today = nextRun(p.d[days[0]], t), late = nextRun(p.d[days[1]], t + 1440);
    if (late && late[0] >= 1440 && (!today || late[0] - 1440 < today[0])) return [late[0] - 1440, late[1]]; // last night's late buses
    return today;
  }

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
  function raptor(from, to, date, time, buses = true) {
    const trips = tripsFor(date), days = busDays(date), n = ST.length;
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
      if (buses) for (const s of marked) for (const [bpi, i] of busAt[s]) {
        const p = BUS.pats[bpi], run = busDeparture(p, days, arr[k - 1][s] + p.w[i] - p.o[i]);
        if (!run) continue;
        const dep = run[0] + p.o[i];
        for (let j = i + 1; j < p.s.length; j++) {
          if (p.no.has(i * 64 + j)) continue;
          const b = p.s[j], t = dep + p.o[j] - p.o[i] + p.w[j] + BUS_SLACK;
          if (t < arr[k][b] && t < target()) {
            arr[k][b] = t; best[b] = Math.min(best[b], t);
            par[k][b] = { kind: "bus", bpi, from: i, to: j, dep, every: run[1] };
            next.add(b);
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
      if (p.kind === "bus") {
        const bp = BUS.pats[p.bpi], from = bp.s[p.from];
        legs.unshift({
          kind: "bus", agency: BROUTES[bp.r].agency, route: BROUTES[bp.r],
          from: ST[from].id, to: ST[s].id, dep: p.dep, arr: res.arr[k][s], every: p.every,
          ride: bp.o[p.to] - bp.o[p.from], walkIn: bp.w[p.from], walkOut: bp.w[p.to],
          fromStop: BUS.names[bp.n[p.from]], toStop: BUS.names[bp.n[p.to]], fare: bp.fareOf(p.from, p.to),
          stops: [ST[from].id, ST[s].id],
        });
        s = from;
        k--;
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

  function earliest(from, to, date, time, buses) {
    const res = raptor(from, to, date, time, buses);
    let bestK = -1, bestT = INF, bestTo = -1;
    for (let k = 0; k < res.arr.length; k++) for (const t of to) if (res.arr[k][t] < bestT - 0.5) { bestT = res.arr[k][t]; bestK = k; bestTo = t; }
    if (bestK < 0) return null;
    let legs = rebuild(res, bestK, bestTo);
    if (!legs.some(isRide)) return null;
    return legs;
  }

  const isRide = (l) => l.kind === "ride" || l.kind === "bus";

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
  // A bus, or a run of one operator's buses and trains (Muni, VTA) on one fare: the highest fare among them.
  function priceBus(legs, rider) {
    const fares = legs.map((l) => (l.kind === "bus" ? l.fare : T.fares[l.agency] && T.fares[l.agency].flat));
    const bus = legs.find((l) => l.kind === "bus"), op = BUS.ops[bus.agency];
    if (fares.some((f) => f == null)) return { adult: null, paid: null, note: `${op.name} doesn't publish its fares in its data. Check with ${op.name}.` };
    const adult = Math.max(...fares), muni = op.group === "MUNI";
    const paid = rider === "adult" ? adult : rider === "child" || (muni && rider === "youth") ? 0 : halfOff(adult);
    return { adult, paid, note: bus.route.short ? "Route " + bus.route.short : "" };
  }
  function zoneNote(a, b) {
    const n = Math.abs(Number(a) - Number(b)) + 1;
    return Number.isFinite(n) ? `${n} zone${n > 1 ? "s" : ""}` : "";
  }

  function fareFor(legs, rider) {
    const rides = legs.filter(isRide);
    const groups = [];
    // Trains of one system share a fare, as do one operator's buses (and Muni's and VTA's buses with their trains).
    const fareKey = (l) => (l.kind === "bus" ? BUS.ops[l.agency].group || "bus:" + l.agency : l.agency);
    for (const l of rides) {
      const g = groups[groups.length - 1], k = fareKey(l);
      if (g && g.key === k && (l.kind === "bus" || g.bus || ["BART", "CT", "SMART", "VTA", "MUNI"].includes(k))) { g.legs.push(l); if (l.kind === "bus") { g.bus = true; g.agency = l.agency; } }
      else groups.push({ key: k, agency: l.agency, legs: [l], bus: l.kind === "bus" });
    }
    const items = [];
    let total = 0, complete = true, lastTap = null;
    groups.forEach((g, i) => {
      const p = g.bus ? priceBus(g.legs, rider) : priceGroup(g.agency, g.legs, rider);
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
      const legs = earliest(from, to, date, t, opts.buses !== false);
      if (!legs) break;
      const fi = legs.findIndex(isRide), firstRide = legs[fi];
      let clock = firstRide.dep - (firstRide.kind === "bus" ? firstRide.walkIn : 0);
      for (let i = fi - 1; i >= 0; i--) { legs[i].arr = clock; legs[i].dep = clock -= legs[i].minutes; }
      const dep = legs[0].dep - (legs[0].kind === "bus" ? legs[0].walkIn : 0), arr = legs[legs.length - 1].arr;
      const key = firstRide.dep + "|" + arr;
      if (!seen.has(key)) {
        seen.add(key);
        if (!opts.arriveBy || arr <= opts.time) {
          if (out.length && out[out.length - 1].arr >= arr) out.pop();
          out.push({ dep, arr, minutes: arr - dep, transfers: legs.filter(isRide).length - 1, legs, fare: fareFor(legs, rider) });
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

  const api = { stations: () => ST, station: (id) => ST[IX[id]], plan, fareFor, runningAt, feeds: T.feeds, busOps: BUS.ops };
  root.Planner = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
