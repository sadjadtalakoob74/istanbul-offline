/* Offline routing engine: road A* on OpenStreetMap data + public-transport journey planner. */
(function () {
  'use strict';

  const R = 6371008.8;
  const WALK_MPS = 4.7 / 3.6;
  const TRANSIT_SPEED = { metro: 38, marmaray: 48, metrobus: 27, tram: 21, funicular: 16, cablecar: 12, ferry: 20 };
  const TRANSIT_WAIT = { metro: 4.5, marmaray: 6.5, metrobus: 4.5, tram: 5, funicular: 6, cablecar: 7, ferry: 18 };
  const RAIL_SPEED_OVERRIDE = { M4: 43, M11: 58, M8: 40 }; // km/h for long, fast metro lines
  const EMPTY_NAMES = new Set(['', 'Steps', 'Path', 'Footpath', 'Service road', 'Track', 'Cycle path']);

  function hav(lat1, lon1, lat2, lon2) {
    const p1 = lat1 * Math.PI / 180, p2 = lat2 * Math.PI / 180;
    const dp = p2 - p1, dl = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function bearing(aLat, aLon, bLat, bLon) {
    const p1 = aLat * Math.PI / 180, p2 = bLat * Math.PI / 180, dl = (bLon - aLon) * Math.PI / 180;
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function angleDiff(from, to) {
    let d = (to - from) % 360;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d;
  }

  // ---------------------------------------------------------------------------
  // Min-heap (parallel arrays for speed)
  // ---------------------------------------------------------------------------
  class MinHeap {
    constructor() { this.f = []; this.n = []; }
    get size() { return this.f.length; }
    push(f, n) {
      const F = this.f, N = this.n;
      let i = F.length;
      F.push(f); N.push(n);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (F[p] <= f) break;
        F[i] = F[p]; N[i] = N[p]; i = p;
      }
      F[i] = f; N[i] = n;
    }
    pop() {
      const F = this.f, N = this.n;
      const top = N[0];
      const lf = F.pop(), ln = N.pop();
      const len = F.length;
      if (len) {
        let i = 0;
        while (true) {
          let l = 2 * i + 1;
          if (l >= len) break;
          let r = l + 1;
          let m = (r < len && F[r] < F[l]) ? r : l;
          if (F[m] >= lf) break;
          F[i] = F[m]; N[i] = N[m]; i = m;
        }
        F[i] = lf; N[i] = ln;
      }
      return top;
    }
  }

  // ---------------------------------------------------------------------------
  // Road graph
  // ---------------------------------------------------------------------------
  class RoadGraph {
    constructor(raw, mode) {
      this.mode = mode;
      this.n = raw.lat.length;
      this.lat = Float64Array.from(raw.lat);
      this.lon = Float64Array.from(raw.lon);
      this.head = Int32Array.from(raw.head);
      this.to = Int32Array.from(raw.to);
      this.time = Float64Array.from(raw.time);
      this.dist = Float64Array.from(raw.dist);
      this.name = Int32Array.from(raw.name);
      this.names = raw.names;
      this.emptyNameId = this.names.indexOf('');
      this.maxSnap = mode === 'drive' ? 2600 : 1400;
      this.heurSpeed = mode === 'drive' ? 23.0 : 1.38;
      this.buildGrid();
    }

    buildGrid() {
      const CLAT = 0.003, CLON = 0.004;
      this.CLAT = CLAT; this.CLON = CLON;
      const grid = new Map();
      const lat = this.lat, lon = this.lon, n = this.n;
      for (let i = 0; i < n; i++) {
        const key = Math.floor(lat[i] / CLAT) * 100003 + Math.floor(lon[i] / CLON);
        let cell = grid.get(key);
        if (!cell) { cell = []; grid.set(key, cell); }
        cell.push(i);
      }
      this.grid = grid;
    }

    snap(lat, lon, maxM) {
      const CLAT = this.CLAT, CLON = this.CLON, grid = this.grid;
      const maxRing = Math.ceil((maxM || this.maxSnap) / (CLAT * 111000)) + 1;
      const ci = Math.floor(lat / CLAT), cj = Math.floor(lon / CLON);
      let best = -1, bestD = Infinity;
      const cells = [0.003 * 111000, 0.004 * 111000 * Math.cos(lat * Math.PI / 180)];
      const minStep = Math.min(cells[0], cells[1]);
      const latArr = this.lat, lonArr = this.lon;
      for (let r = 0; r <= maxRing; r++) {
        for (let di = -r; di <= r; di++) {
          for (let dj = -r; dj <= r; dj++) {
            if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
            const cell = grid.get((ci + di) * 100003 + (cj + dj));
            if (!cell) continue;
            for (let k = 0; k < cell.length; k++) {
              const idx = cell[k];
              const d = hav(lat, lon, latArr[idx], lonArr[idx]);
              if (d < bestD) { bestD = d; best = idx; }
            }
          }
        }
        if (best >= 0 && r > 0) {
          const lower = (r * minStep) * (r * minStep);
          if (lower > bestD) break;
        }
      }
      if (best < 0 || bestD > (maxM || this.maxSnap)) return null;
      return { node: best, dist: bestD };
    }

    route(from, to) {
      const s = this.snap(from.lat, from.lon);
      const t = this.snap(to.lat, to.lon);
      if (!s) return { error: 'No routable street near the starting point.' };
      if (!t) return { error: 'No routable street near the destination.' };
      const n = this.n, head = this.head, toArr = this.to, timeArr = this.time, distArr = this.dist, nameArr = this.name;
      const latArr = this.lat, lonArr = this.lon;
      const S = s.node, T = t.node;
      const tLat = latArr[T], tLon = lonArr[T];

      if (S === T) {
        const d = hav(from.lat, from.lon, to.lat, to.lon);
        return {
          mode: this.mode, distance: d, duration: d / (this.mode === 'drive' ? 3 : 1.3),
          coords: [[from.lat, from.lon], [to.lat, to.lon]],
          steps: [{ maneuver: 'start', text: 'You are already at the destination', distance: 0, duration: 0, lat: from.lat, lon: from.lon, startDist: 0, endDist: 0 },
                  { maneuver: 'arrive', text: 'Arrive at destination', distance: 0, duration: 0, lat: to.lat, lon: to.lon, startDist: 0, endDist: 0 }],
          snap: { from: s.dist, to: t.dist, fromLat: latArr[S], fromLon: lonArr[S], toLat: tLat, toLon: tLon },
        };
      }

      const g = new Float64Array(n).fill(Infinity);
      const parent = new Int32Array(n).fill(-1);
      const pEdge = new Int32Array(n).fill(-1);
      const closed = new Uint8Array(n);
      const heap = new MinHeap();
      const hv = this.heurSpeed;
      g[S] = 0;
      heap.push(hav(latArr[S], lonArr[S], tLat, tLon) / hv, S);
      let found = false;

      while (heap.size) {
        const u = heap.pop();
        if (closed[u]) continue;
        if (u === T) { found = true; break; }
        closed[u] = 1;
        const gu = g[u];
        const end = head[u + 1];
        for (let e = head[u]; e < end; e++) {
          const v = toArr[e];
          if (closed[v]) continue;
          const ng = gu + timeArr[e];
          if (ng < g[v]) {
            g[v] = ng;
            parent[v] = u;
            pEdge[v] = e;
            heap.push(ng + hav(latArr[v], lonArr[v], tLat, tLon) / hv, v);
          }
        }
      }
      if (!found) return { error: this.mode === 'drive' ? 'No drive route found. The destination may be on an island or traffic-free area.' : 'No walking route found. The destination may be across water without a bridge.' };

      // Reconstruct node + edge path.
      const revNodes = [], revEdges = [];
      let cur = T;
      while (cur !== -1) {
        revNodes.push(cur);
        revEdges.push(pEdge[cur]);
        if (cur === S) break;
        cur = parent[cur];
      }
      revNodes.reverse();
      revEdges.reverse(); // revEdges[0] is the dummy -1 at start; last edge index k connects nodes[k] -> nodes[k+1]
      let totalDist = 0, totalTime = 0;
      for (let k = 1; k < revEdges.length; k++) {
        const e = revEdges[k];
        totalDist += distArr[e];
        totalTime += timeArr[e];
      }

      // Path coordinates (lat, lon).
      const coords = revNodes.map(v => [latArr[v], lonArr[v]]);
      const steps = this.buildSteps(revNodes, revEdges, totalDist);

      // For walking, include the short straight connector from the actual point to the snapped path.
      let extraDist = 0, extraTime = 0;
      if (this.mode === 'walk') {
        extraDist = s.dist + t.dist;
        extraTime = extraDist / WALK_MPS;
        if (s.dist > 8) coords.unshift([from.lat, from.lon]);
        if (t.dist > 8) coords.push([to.lat, to.lon]);
      }

      return {
        mode: this.mode,
        distance: totalDist + extraDist,
        duration: totalTime + extraTime,
        streetDistance: totalDist,
        coords,
        steps,
        snap: { from: s.dist, to: t.dist, fromLat: latArr[S], fromLon: lonArr[S], toLat: tLat, toLon: tLon },
      };
    }

    buildSteps(nodes, edges, totalDist) {
      const latArr = this.lat, lonArr = this.lon, distArr = this.dist, timeArr = this.time, nameArr = this.name, names = this.names;
      const groups = [];
      let curGroup = null, prevBearing = null;
      for (let k = 1; k < edges.length; k++) {
        const e = edges[k];
        const a = nodes[k - 1], b = nodes[k];
        const bng = bearing(latArr[a], lonArr[a], latArr[b], lonArr[b]);
        const nm = nameArr[e];
        const empty = EMPTY_NAMES.has(names[nm] || '');
        let startNew = !curGroup || curGroup.nameId !== nm;
        if (!startNew && empty && prevBearing !== null && Math.abs(angleDiff(prevBearing, bng)) > 38) startNew = true;
        if (startNew) {
          curGroup = { nameId: nm, firstBearing: bng, lastBearing: bng, distance: 0, duration: 0, startVertex: k - 1, edgeCount: 0 };
          groups.push(curGroup);
        }
        curGroup.lastBearing = bng;
        curGroup.distance += distArr[e];
        curGroup.duration += timeArr[e];
        curGroup.edgeCount++;
        prevBearing = bng;
      }

      const steps = [];
      let cum = 0;
      for (let i = 0; i < groups.length; i++) {
        const grp = groups[i];
        const v = nodes[grp.startVertex];
        const nm = names[grp.nameId] || '';
        const hasName = nm && !EMPTY_NAMES.has(nm);
        let maneuver = 'straight', text = '';
        if (i === 0) {
          maneuver = 'start';
          const compass = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(grp.firstBearing / 45) % 8];
          text = 'Head ' + compass + (hasName ? ' on ' + nm : '');
        } else {
          const d = angleDiff(groups[i - 1].lastBearing, grp.firstBearing);
          const ad = Math.abs(d);
          const side = d > 0 ? 'right' : 'left';
          if (ad < 22) { maneuver = 'straight'; text = hasName ? 'Continue on ' + nm : 'Continue straight'; }
          else if (ad < 60) { maneuver = 'slight-' + side; text = 'Keep ' + side + (hasName ? ' onto ' + nm : ''); }
          else if (ad < 135) { maneuver = side; text = 'Turn ' + side + (hasName ? ' onto ' + nm : ''); }
          else if (ad < 170) { maneuver = 'sharp-' + side; text = 'Sharp ' + side + (hasName ? ' onto ' + nm : ''); }
          else { maneuver = 'uturn'; text = 'Turn back' + (hasName ? ' onto ' + nm : ''); }
        }
        steps.push({ maneuver, text, road: hasName ? nm : '', lat: latArr[v], lon: lonArr[v], distance: grp.distance, duration: grp.duration, startDist: cum, endDist: cum + grp.distance });
        cum += grp.distance;
      }
      const last = nodes[nodes.length - 1];
      steps.push({ maneuver: 'arrive', text: 'Arrive at destination', road: '', lat: latArr[last], lon: lonArr[last], distance: 0, duration: 0, startDist: totalDist, endDist: totalDist });
      return steps;
    }
  }

  let roadsPromise = null;
  let roadGraphs = null;

  function ensureRoads(onStage) {
    if (roadGraphs) return Promise.resolve(roadGraphs);
    if (roadsPromise) return roadsPromise;
    roadsPromise = (async () => {
      if (onStage) onStage('Loading offline street map…');
      const res = await fetch('data/roads.json.gz');
      if (!res.ok) throw new Error('Street data not found (' + res.status + ')');
      const raw = await res.json();
      if (onStage) onStage('Indexing walking streets…');
      await new Promise(r => setTimeout(r, 20));
      const walk = new RoadGraph(raw.walk, 'walk');
      if (onStage) onStage('Indexing driving roads…');
      await new Promise(r => setTimeout(r, 20));
      const drive = new RoadGraph(raw.drive, 'drive');
      roadGraphs = { walk, drive };
      return roadGraphs;
    })();
    roadsPromise.catch(() => { roadsPromise = null; });
    return roadsPromise;
  }

  async function routeRoad(mode, from, to, onStage) {
    const g = await ensureRoads(onStage);
    if (mode !== 'drive') mode = 'walk';
    return g[mode].route(from, to);
  }

  // ---------------------------------------------------------------------------
  // Public transport journey planner (rail + Metrobüs + ferries + İETT buses)
  // ---------------------------------------------------------------------------
  // Nodes in the routing graph:
  //   occurrences  one (pattern, stop) pair per stop of every line/pattern
  //   hubs         one per physical stop (or group of interchange rail stations)
  // Boarding happens at a hub and pays the wait for the next vehicle. Alighting is free.
  // Walking between nearby hubs lets passengers change stops, lines and modes.
  const BUS_COLOR = '#E56B2F';
  const ACCESS_SPEED = 1.2;          // m/s, walking to or from a stop
  const ACCESS_FACTOR = 1.3;         // street distance / straight-line distance
  const ACCESS_COMFORT = 1.25;       // planner cost multiplier for walking to and from stops
  const MAX_ACCESS_M = 2800;         // furthest straight-line walk to a stop
  const MAX_TRANSFER_M = 380;        // furthest walk between two stops when changing
  const TRANSFER_PENALTY = 8;        // seconds, crossing / finding the stop
  const BOARD_PENALTY = 210;          // seconds, makes simpler journeys win over many short rides
  const METROBUS_ROUTE = /^34(A|AS|BZ|C|G|U|Z|T)?$/;
  const DAY = 86400;
  // Rail has no public timetable here: boarding is possible 06:00-24:00. These metro lines also run all
  // night after Friday and Saturday, about every 20 minutes.
  const RAIL_OPEN = 6 * 3600;
  const NIGHT_LINES = new Set(['M1A', 'M1B', 'M2', 'M4', 'M5', 'M6', 'M7']), NIGHT_WAIT = 600;
  let tgCache = null;

  function istanbulClock() {
    // Turkey uses UTC+3 all year. Shift the UTC clock and read it back as UTC.
    const d = new Date(Date.now() + 3 * 3600 * 1000);
    return { sec: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(), day: d.getUTCDay() };
  }

  function lowerBound(arr, x) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; }
    return lo;
  }

  // Position of each stop along a drawn line, so a ride can be drawn on the real track or road.
  function measureShape(shape, pts) {
    if (!shape || shape.length < 2) return null;
    const cum = [0], k = Math.cos(41 * Math.PI / 180);
    for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + hav(shape[i - 1][0], shape[i - 1][1], shape[i][0], shape[i][1]));
    const project = (p, from) => {
      let best = Infinity, at = from;
      for (let i = 1; i < shape.length; i++) {
        if (cum[i] < from) continue;
        const a = shape[i - 1], b = shape[i], dx = (b[1] - a[1]) * k, dy = b[0] - a[0], L = dx * dx + dy * dy;
        let t = L ? ((p[1] - a[1]) * k * dx + (p[0] - a[0]) * dy) / L : 0;
        const seg = cum[i] - cum[i - 1], t0 = seg > 0 ? Math.max(0, (from - cum[i - 1]) / seg) : 0;
        t = Math.max(t0, Math.min(1, t));
        const d = hav(p[0], p[1], a[0] + dy * t, a[1] + (b[1] - a[1]) * t);
        if (d < best - 1) { best = d; at = cum[i - 1] + seg * t; }
      }
      return { at, off: best };
    };
    const pos = []; let from = 0;
    for (const p of pts) { const r = project(p, from); if (r.off > 400) return null; pos.push(r.at); from = r.at; }
    return { shape, cum, pos };
  }
  function sliceShape(m, qa, qb) {
    const lo = Math.min(m.pos[qa], m.pos[qb]), hi = Math.max(m.pos[qa], m.pos[qb]), out = [];
    const at = d => {
      let i = Math.max(1, lowerBound(m.cum, d)); i = Math.min(i, m.cum.length - 1);
      const seg = m.cum[i] - m.cum[i - 1], t = seg > 0 ? (d - m.cum[i - 1]) / seg : 0, a = m.shape[i - 1], b = m.shape[i];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    };
    out.push(at(lo));
    for (let i = 0; i < m.cum.length; i++) if (m.cum[i] > lo && m.cum[i] < hi) out.push(m.shape[i]);
    out.push(at(hi));
    return m.pos[qa] <= m.pos[qb] ? out : out.reverse();
  }

  function buildTransitGraph(lines, busNet) {
    if (tgCache && tgCache.lines === lines && tgCache.busNet === busNet) return tgCache;
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const hubs = [], railHubs = [], occs = [], patterns = [];
    const hasBus = !!(busNet && busNet.patterns && busNet.patterns.length && busNet.stops);
    const ferry = (busNet && busNet.ferry) || null;
    const metrobus = lines.find(l => l.type === 'metrobus');

    function railHubFor(st) {
      for (const h of railHubs) {
        const dist = hav(h.lat, h.lon, st.lat, st.lon);
        if ((h.name === st.name && dist < 650) || dist < 170) return h;
      }
      const h = { kind: 'rail', name: st.name, lat: st.lat, lon: st.lon, idx: hubs.length };
      hubs.push(h); railHubs.push(h);
      return h;
    }

    // First create rail interchange hubs, then one hub per bus stop.
    lines.forEach(line => line.stations.forEach(st => { if (st.open !== false) railHubFor(st); }));
    const railHubCount = hubs.length;
    if (hasBus) {
      busNet.stops.forEach((s, i) => {
        hubs.push({ kind: 'bus', name: s[0], lat: s[1], lon: s[2], dir: s[3] || '', idx: railHubCount + i, stopIdx: i });
      });
    }

    const ferryHubStart = hubs.length;
    if (ferry) ferry.stops.forEach((s, i) => hubs.push({ kind: 'ferry', name: s[0], lat: s[1], lon: s[2], dir: '', idx: ferryHubStart + i, stopIdx: i }));

    // Rail patterns. Metrobüs uses its real timetable (routes 34*) when the bus network is loaded. Each line gets one pattern per direction.
    lines.forEach((line, li) => {
      if (hasBus && line.type === 'metrobus') return;
      const open = [];
      line.stations.forEach((st, si) => { if (st.open !== false) open.push({ st, si, hub: railHubFor(st) }); });
      if (open.length < 2) return;
      const speedMpm = (RAIL_SPEED_OVERRIDE[line.code] || TRANSIT_SPEED[line.type] || 30) * 1000 / 60;
      const fwd = measureShape(line.geo, open.map(o => [o.st.lat, o.st.lon])) || measureShape(line.geo.slice().reverse(), open.map(o => [o.st.lat, o.st.lon]));
      [open, open.slice().reverse()].forEach((dirOpen, back) => {
        const track = fwd && { shape: fwd.shape, cum: fwd.cum, pos: back ? fwd.pos.slice().reverse() : fwd.pos };
        const offs = [0];
        for (let i = 1; i < dirOpen.length; i++) {
          const a = dirOpen[i - 1].st, b = dirOpen[i].st;
          offs.push(offs[i - 1] + (hav(a.lat, a.lon, b.lat, b.lon) * 1.18 / speedMpm + 0.35) * 60);
        }
        const pidx = patterns.length, occsP = [];
        dirOpen.forEach((o, seq) => {
          const occ = occs.length;
          occs.push({ lat: o.st.lat, lon: o.st.lon, name: o.st.name, dir: '', hub: o.hub.idx, pattern: pidx, seq });
          occsP.push(occ);
        });
        patterns.push({
          kind: 'rail', lineIdx: li, code: line.code, lineName: line.name, type: line.type, typeLabel: line.typeLabel,
          color: line.color, waitSec: (TRANSIT_WAIT[line.type] || 5) * 60, headsign: dirOpen[dirOpen.length - 1].st.name, offs, occs: occsP, track,
        });
      });
    });

    // İETT bus patterns.
    if (hasBus) {
      busNet.patterns.forEach(bp => {
        const routeIdx = bp[0], headsign = bp[1], dir = bp[2], stopIdxs = bp[3], offs = bp[4], wd = bp[5] || [], sat = bp[6] || [], sun = bp[7] || [];
        if (!stopIdxs || stopIdxs.length < 2) return;
        const route = busNet.routes[routeIdx] || ['Bus', ''];
        const pidx = patterns.length, occsP = [];
        let valid = true;
        for (let q = 0; q < stopIdxs.length; q++) {
          const sidx = stopIdxs[q], s = busNet.stops[sidx];
          if (!s) { valid = false; break; }
          const occ = occs.length;
          occs.push({ lat: s[1], lon: s[2], name: s[0], dir: s[3] || '', hub: railHubCount + sidx, pattern: pidx, seq: q });
          occsP.push(occ);
        }
        if (!valid) { occs.length -= occsP.length; return; }
        const mb = METROBUS_ROUTE.test(route[0]);
        patterns.push({
          kind: 'bus', routeIdx, code: route[0], lineName: route[1] || headsign, type: mb ? 'metrobus' : 'bus', typeLabel: mb ? 'Metrobüs' : 'Bus', color: mb && metrobus ? metrobus.color : BUS_COLOR,
          headsign, dir, offs: offs.slice(), days: [sun, wd, wd, wd, wd, wd, sat], occs: occsP,
          geo: mb && metrobus ? metrobus.geo : null,
        });
      });
    }

    // Ferries: every pier-to-pier pattern with its own timetable and sailing track.
    if (ferry) ferry.patterns.forEach((fp, fi) => {
      const line = ferry.lines[fp[0]], pidx = patterns.length;
      const occsP = fp[2].map((si, seq) => {
        const s = ferry.stops[si];
        occs.push({ lat: s[1], lon: s[2], name: s[0], dir: '', hub: ferryHubStart + si, pattern: pidx, seq });
        return occs.length - 1;
      });
      patterns.push({
        kind: 'ferry', ferryIdx: fi, lineIdx: fp[0], code: 'Ferry', lineName: line.name + ' (' + line.operator + ')', operator: line.operator, type: 'ferry', typeLabel: 'Ferry', color: line.color,
        headsign: fp[1], offs: fp[3], days: fp[5].map(i => fp[4][i]), occs: occsP,
        track: measureShape(fp[6], fp[2].map(si => [ferry.stops[si][1], ferry.stops[si][2]])),
      });
    });

    const N = occs.length, H = hubs.length;
    const occPattern = new Int32Array(N), occSeq = new Int32Array(N), occHub = new Int32Array(N);
    const hubLat = new Float64Array(H), hubLon = new Float64Array(H);
    for (let i = 0; i < N; i++) { occPattern[i] = occs[i].pattern; occSeq[i] = occs[i].seq; occHub[i] = occs[i].hub; }
    for (let h = 0; h < H; h++) { hubLat[h] = hubs[h].lat; hubLon[h] = hubs[h].lon; }

    const rideTo = new Int32Array(N).fill(-1), rideCost = new Float64Array(N), rideDist = new Float64Array(N);
    const hubFirstOcc = new Int32Array(H).fill(-1), boardNext = new Int32Array(N).fill(-1);
    patterns.forEach(p => {
      const oa = p.occs;
      for (let q = 0; q < oa.length; q++) {
        const occ = oa[q];
        if (q < oa.length - 1) {
          const nx = oa[q + 1];
          rideTo[occ] = nx;
          rideCost[occ] = Math.max(20, p.offs[q + 1] - p.offs[q]);
          rideDist[occ] = hav(occs[occ].lat, occs[occ].lon, occs[nx].lat, occs[nx].lon) * 1.2;
        }
        const h = occs[occ].hub;
        boardNext[occ] = hubFirstOcc[h];
        hubFirstOcc[h] = occ;
      }
    });

    // Walking links between nearby hubs (cell size about 440 m x 420 m).
    const CLAT = 0.004, CLON = 0.005, KEY = 100003;
    const grid = new Map();
    for (let h = 0; h < H; h++) {
      const key = Math.floor(hubLat[h] / CLAT) * KEY + Math.floor(hubLon[h] / CLON);
      let cell = grid.get(key);
      if (!cell) { cell = []; grid.set(key, cell); }
      cell.push(h);
    }
    const walkAdj = Array.from({ length: H }, () => []);
    let walkEdges = 0;
    for (let h = 0; h < H; h++) {
      const ci = Math.floor(hubLat[h] / CLAT), cj = Math.floor(hubLon[h] / CLON);
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const cell = grid.get((ci + di) * KEY + (cj + dj));
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) {
          const j = cell[k];
          if (j <= h) continue;
          const d = hav(hubLat[h], hubLon[h], hubLat[j], hubLon[j]);
          if (d > MAX_TRANSFER_M) continue;
          const wd = d * 1.22, cost = wd / ACCESS_SPEED + (d < 3 ? 0 : TRANSFER_PENALTY);
          walkAdj[h].push({ to: j, cost, dist: wd });
          walkAdj[j].push({ to: h, cost, dist: wd });
          walkEdges += 2;
        }
      }
    }

    const rings = Math.ceil(MAX_ACCESS_M / (CLAT * 111000)) + 1;
    function accessHubs(lat, lon) {
      const ci = Math.floor(lat / CLAT), cj = Math.floor(lon / CLON), out = [];
      for (let r = 0; r <= rings; r++) {
        for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) {
          if (r > 0 && Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const cell = grid.get((ci + di) * KEY + (cj + dj));
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const h = cell[k], d = hav(lat, lon, hubLat[h], hubLon[h]);
            if (d <= MAX_ACCESS_M) {
              const dist = d * ACCESS_FACTOR;
              out.push({ hub: h, dist, time: dist / ACCESS_SPEED, cost: dist / ACCESS_SPEED * ACCESS_COMFORT });
            }
          }
        }
      }
      return out;
    }

    const stats = { hubs: H, railHubs: railHubCount, busHubs: ferryHubStart - railHubCount, ferryHubs: H - ferryHubStart, occurrences: N, patterns: patterns.length, walkEdges };
    tgCache = { lines, busNet: busNet || null, hubs, occs, patterns, N, H, S: N + H, T: N + H + 1, total: N + H + 2,
      occPattern, occSeq, occHub, rideTo, rideCost, rideDist, hubFirstOcc, boardNext, walkAdj, accessHubs, stats };
    if (typeof performance !== 'undefined') { tgCache.buildMs = Math.round(performance.now() - t0); stats.buildMs = tgCache.buildMs; }
    return tgCache;
  }

  // Next departures (seconds after today's midnight) from stop `seq`, at or after `clockSec` (which may pass midnight).
  // Yesterday's late trips and tomorrow's first trips are included.
  function nextDepartures(pattern, seq, clockSec, day, count) {
    const off = pattern.offs[seq] || 0, first = Math.floor(clockSec / DAY) - 1, out = [];
    for (let d = first; d <= first + 2 && out.length < count; d++) {
      const arr = pattern.days[(((day + d) % 7) + 7) % 7];
      if (!arr || !arr.length) continue;
      const shift = d * DAY + off;
      for (let i = lowerBound(arr, clockSec - shift); i < arr.length && out.length < count; i++) out.push(arr[i] + shift);
    }
    return count > 1 ? out.sort((x, y) => x - y) : out;
  }

  // Seconds until the passenger can board. Infinity when nothing runs in the next day.
  function boardWait(pattern, seq, clockSec, day) {
    if (pattern.days) {
      let best = Infinity;
      const off = pattern.offs[seq] || 0, today = Math.floor(clockSec / DAY);
      for (let d = today - 1; d <= today + 1; d++) {
        const arr = pattern.days[(((day + d) % 7) + 7) % 7];
        if (!arr || !arr.length) continue;
        const want = clockSec - d * DAY - off, i = lowerBound(arr, want);
        if (i < arr.length && arr[i] - want < best) best = arr[i] - want;
      }
      return best;
    }
    const now = ((clockSec % DAY) + DAY) % DAY;
    if (now >= RAIL_OPEN) return pattern.waitSec + 30;
    const dow = (((day + Math.floor(clockSec / DAY)) % 7) + 7) % 7;
    if ((dow === 6 || dow === 0) && NIGHT_LINES.has(pattern.code)) return NIGHT_WAIT;
    return RAIL_OPEN - now + pattern.waitSec;
  }

  function walkOnlyResult(from, to) {
    const dist = hav(from.lat, from.lon, to.lat, to.lon) * ACCESS_FACTOR;
    const time = dist / ACCESS_SPEED;
    const destName = to.name || 'destination';
    const coords = [[from.lat, from.lon], [to.lat, to.lon]];
    const leg = { kind: 'walk', role: 'start', time, dist, fromName: from.name || 'Start', toName: destName, to: { lat: to.lat, lon: to.lon, name: destName }, coords };
    const steps = [
      { maneuver: 'walk', text: 'Walk to ' + destName, detail: Math.max(1, Math.round(time / 60)) + ' min', lat: from.lat, lon: from.lon, startDist: 0, endDist: dist, legIndex: 0 },
      { maneuver: 'arrive', text: 'Arrive at ' + destName, detail: '', lat: to.lat, lon: to.lon, startDist: dist, endDist: dist },
    ];
    return { mode: 'transit', legs: [leg], steps, coords, distance: dist, duration: time, rides: 0, transfers: 0, walkOnly: true, walkTime: time, waitTime: 0 };
  }

  function routeTransit(lines, from, to, busNet, opts) {
    const tg = buildTransitGraph(lines, busNet);
    const { hubs, occs, patterns, N, H, S, T, total, occPattern, occSeq, occHub, rideTo, rideCost, rideDist, hubFirstOcc, boardNext, walkAdj, accessHubs } = tg;
    const clock = (opts && opts.clock) || istanbulClock();
    const boardPenalty = (opts && opts.boardPenalty != null) ? opts.boardPenalty : BOARD_PENALTY;
    const departSec = clock.sec, day = clock.day, without = new Set((opts && opts.without) || []);
    const hubCoords = h => ({ name: hubs[h].name, lat: hubs[h].lat, lon: hubs[h].lon, hubKind: hubs[h].kind, dir: hubs[h].dir || '' });

    const startHubs = accessHubs(from.lat, from.lon), endHubs = accessHubs(to.lat, to.lon);
    const directDist = hav(from.lat, from.lon, to.lat, to.lon), directTime = directDist * ACCESS_FACTOR / ACCESS_SPEED;
    const canWalkOnly = directTime <= 2400;
    if (!startHubs.length) {
      if (canWalkOnly) return walkOnlyResult(from, to);
      return { error: 'No bus, metro, tram, Metrobüs or ferry stop within 2.8 km of the starting point. Walking and driving work inside central Istanbul.' };
    }
    if (!endHubs.length) {
      if (canWalkOnly) return walkOnlyResult(from, to);
      return { error: 'No bus, metro, tram, Metrobüs or ferry stop within 2.8 km of the destination. Walking and driving work inside central Istanbul.' };
    }

    const dist = new Float64Array(total).fill(Infinity), parent = new Int32Array(total).fill(-1), pEdge = new Array(total).fill(null), closed = new Uint8Array(total);
    const endCost = new Float64Array(H).fill(Infinity), endDist = new Float64Array(H);
    for (const e of endHubs) { endCost[e.hub] = e.cost; endDist[e.hub] = e.dist; }
    const heap = new MinHeap();
    // `dist` is what the planner minimises (it dislikes walking and changes); `secs` is the real elapsed time.
    const secs = new Float64Array(total);
    const skip = without.size ? patterns.map(p => without.has(p.type)) : null;
    dist[S] = 0; heap.push(0, S);
    const relax = (u, v, cost, edge, real) => {
      const nd = dist[u] + cost;
      if (nd < dist[v]) { dist[v] = nd; secs[v] = secs[u] + (real == null ? cost : real); parent[v] = u; pEdge[v] = edge; heap.push(nd, v); }
    };

    while (heap.size) {
      const u = heap.pop();
      if (closed[u]) continue;
      if (u === T) break;
      closed[u] = 1;
      const du = dist[u];
      if (u === S) {
        for (const e of startHubs) relax(S, N + e.hub, e.cost, { kind: 'start', time: e.time, dist: e.dist, hub: e.hub }, e.time);
      } else if (u < N) {
        const v = rideTo[u];
        if (v >= 0) relax(u, v, rideCost[u], { kind: 'ride', cost: rideCost[u], dist: rideDist[u] });
        const hub = occHub[u];
        relax(u, N + hub, 0, { kind: 'alight', hub });
      } else if (u < N + H) {
        const h = u - N;
        if (endCost[h] < Infinity) relax(u, T, endCost[h], { kind: 'end', time: endCost[h] / ACCESS_COMFORT, dist: endDist[h], hub: h }, endCost[h] / ACCESS_COMFORT);
        for (let occ = hubFirstOcc[h]; occ !== -1; occ = boardNext[occ]) {
          if (closed[occ] || rideTo[occ] < 0 || (skip && skip[occPattern[occ]])) continue;
          const wait = boardWait(patterns[occPattern[occ]], occSeq[occ], departSec + secs[u], day);
          if (wait < Infinity) relax(u, occ, wait + boardPenalty, { kind: 'board', wait, at: secs[u] + wait }, wait);
        }
        const adj = walkAdj[h];
        for (let k = 0; k < adj.length; k++) {
          const e = adj[k];
          relax(u, N + e.to, e.cost, { kind: 'walk', cost: e.cost, dist: e.dist, to: e.to });
        }
      }
    }

    if (dist[T] === Infinity) {
      if (canWalkOnly) return walkOnlyResult(from, to);
      return { error: 'No public transport connection found. Try again later or switch to Walk.' };
    }

    // Reconstruct the node and edge chain.
    const rn = [], re = [];
    let cur = T;
    while (cur !== -1) {
      rn.push(cur); re.push(pEdge[cur]);
      if (cur === S) break;
      cur = parent[cur];
    }
    rn.reverse(); re.reverse();
    // rn = [S, ...]; re[i] goes from rn[i-1] to rn[i] for i >= 1.

    const legs = [];
    let i = 1, pendingTransfer = null;
    if (re[1] && re[1].kind === 'start') {
      let d = re[1].dist, t = re[1].time, h = rn[1] - N;
      i = 2;
      while (re[i] && re[i].kind === 'walk') { d += re[i].dist; t += re[i].cost; h = rn[i] - N; i++; }
      legs.push({ kind: 'walk', role: 'start', time: t, dist: d, fromName: from.name || 'Start', toName: hubs[h].name, to: hubCoords(h), coords: [[from.lat, from.lon], [hubs[h].lat, hubs[h].lon]] });
    }

    while (i < re.length) {
      const e = re[i];
      if (e.kind === 'board') {
        const boardOcc = rn[i], wait = e.wait, p = patterns[occPattern[boardOcc]];
        i += 1;
        let rideTime = 0, lastOcc = boardOcc;
        while (i < re.length && re[i] && re[i].kind === 'ride') {
          rideTime += re[i].cost; lastOcc = rn[i]; i++;
        }
        if (re[i] && re[i].kind === 'alight') i++;
        const sOcc = occs[boardOcc], eOcc = occs[lastOcc];
        const rc = [];
        const stepDir = eOcc.seq >= sOcc.seq ? 1 : -1;
        for (let q = sOcc.seq; ; q += stepDir) {
          const o = occs[p.occs[q]];
          rc.push([o.lat, o.lon]);
          if (q === eOcc.seq) break;
        }
        const stops = Math.abs(eOcc.seq - sOcc.seq);
        let drawn = p.track ? sliceShape(p.track, sOcc.seq, eOcc.seq) : null;
        if (!drawn && p.geo) { // Metrobüs routes share one road; either direction of the line fits
          const m = measureShape(p.geo, rc) || measureShape(p.geo.slice().reverse(), rc);
          if (m) drawn = sliceShape(m, 0, rc.length - 1);
        }
        if (drawn && drawn.length > 1) { const a = rc[0], b = rc[rc.length - 1]; rc.length = 0; rc.push(a, ...drawn, b); }
        const board = departSec + e.at, timed = !!p.days;
        const leg = p.kind === 'bus' ? {
          kind: 'ride', type: p.type, typeLabel: p.typeLabel, code: p.code, lineName: p.lineName, color: p.color, headsign: p.headsign,
          from: { name: sOcc.name, lat: sOcc.lat, lon: sOcc.lon, dir: sOcc.dir }, to: { name: eOcc.name, lat: eOcc.lat, lon: eOcc.lon, dir: eOcc.dir },
          toName: p.headsign, stops, time: rideTime + wait, rideTime, wait, board, alight: board + rideTime, timed, dist: 0, coords: rc, patternIdx: occPattern[boardOcc],
        } : {
          kind: 'ride', type: p.type, typeLabel: p.typeLabel, code: p.code, lineName: p.lineName, color: p.color,
          from: { name: sOcc.name, lat: sOcc.lat, lon: sOcc.lon }, to: { name: eOcc.name, lat: eOcc.lat, lon: eOcc.lon },
          headsign: p.headsign, operator: p.operator || '', toName: eOcc.name, stops, time: rideTime + wait, rideTime, wait, board, alight: board + rideTime, timed, dist: 0, coords: rc, lineIdx: p.lineIdx, patternIdx: occPattern[boardOcc],
        };
        if (legs.length && legs[legs.length - 1].kind === 'ride' && !pendingTransfer) {
          const prev = legs[legs.length - 1], same = prev.to.name === leg.from.name || hav(prev.to.lat, prev.to.lon, leg.from.lat, leg.from.lon) < 30;
          legs.push({ kind: 'transfer', fromName: prev.to.name, toName: leg.from.name, from: prev.to, to: leg.from, time: 0, walkTime: 0, penalty: 0, dist: 0, sameStop: same, coords: [[prev.to.lat, prev.to.lon], [leg.from.lat, leg.from.lon]] });
        }
        if (pendingTransfer) {
          legs.push({ kind: 'transfer', fromName: pendingTransfer.fromName, toName: pendingTransfer.toName, from: pendingTransfer.from, to: pendingTransfer.to,
            time: pendingTransfer.time, walkTime: pendingTransfer.time, penalty: 0, dist: pendingTransfer.dist, sameStop: false, coords: pendingTransfer.coords });
          pendingTransfer = null;
        }
        legs.push(leg);
      } else if (e.kind === 'walk') {
        const fromHub = rn[i - 1] - N;
        let d = 0, t = 0, h = fromHub;
        while (re[i] && re[i].kind === 'walk') { d += re[i].dist; t += re[i].cost; h = rn[i] - N; i++; }
        if (re[i] && re[i].kind === 'board') {
          pendingTransfer = { fromName: hubs[fromHub].name, toName: hubs[h].name, from: hubCoords(fromHub), to: hubCoords(h), time: t, dist: d, coords: [[hubs[fromHub].lat, hubs[fromHub].lon], [hubs[h].lat, hubs[h].lon]] };
        } else {
          let endD = d, endT = t;
          if (re[i] && re[i].kind === 'end') { endD += re[i].dist; endT += re[i].time; i++; }
          legs.push({ kind: 'walk', role: 'end', time: endT, dist: endD, fromName: hubs[h].name, toName: to.name || 'Destination', from: hubCoords(h), coords: [[hubs[h].lat, hubs[h].lon], [to.lat, to.lon]] });
        }
      } else if (e.kind === 'end') {
        const h = rn[i - 1] - N;
        legs.push({ kind: 'walk', role: 'end', time: e.time, dist: e.dist, fromName: hubs[h].name, toName: to.name || 'Destination', from: hubCoords(h), coords: [[hubs[h].lat, hubs[h].lon], [to.lat, to.lon]] });
        i++;
      } else {
        i++;
      }
    }

    if (!legs.some(l => l.kind === 'ride')) return walkOnlyResult(from, to);
    // Drop zero-length walks when the start or destination is already at a stop or station.
    for (let k = legs.length - 1; k >= 0; k--) { if (legs[k].kind === 'walk' && legs[k].dist < 8) legs.splice(k, 1); }

    // Use drawn geometry for every leg so summary, steps and navigation progress agree.
    legs.forEach(leg => {
      if (leg.kind === 'transfer' && leg.time === 0 && leg.sameStop) { leg.dist = 0; return; }
      let len = 0;
      for (let k = 1; k < leg.coords.length; k++) len += hav(leg.coords[k - 1][0], leg.coords[k - 1][1], leg.coords[k][0], leg.coords[k][1]);
      leg.dist = len;
    });

    const coords = [];
    const pushPt = p => { if (!coords.length || coords[coords.length - 1][0] !== p[0] || coords[coords.length - 1][1] !== p[1]) coords.push(p); };
    pushPt([from.lat, from.lon]);
    let totalDist = 0, totalTime = 0, cum = 0, rideCount = 0, walkTime = 0, waitTime = 0;
    const steps = [];
    legs.forEach((leg, li) => {
      leg.coords.forEach(pushPt);
      totalDist += leg.dist; totalTime += leg.time;
      let text, detail, maneuver;
      if (leg.kind === 'ride') {
        rideCount++;
        walkTime += 0; waitTime += leg.wait;
        text = 'Take ' + (leg.type === 'ferry' ? leg.operator + ' ferry' : leg.code + ' ' + (leg.type === 'bus' ? 'bus' : leg.typeLabel)) + ' toward ' + (leg.headsign || leg.to.name) + ', get off at ' + leg.to.name;
        detail = leg.stops + (leg.stops === 1 ? ' stop' : ' stops') + ' · ' + Math.max(1, Math.round(leg.rideTime / 60)) + ' min' + (leg.wait > 0 ? ' · wait ~' + Math.max(1, Math.round(leg.wait / 60)) + ' min' : '');
        maneuver = 'ride';
      } else if (leg.kind === 'transfer') {
        const same = leg.sameStop || leg.fromName === leg.toName || hav(leg.from.lat, leg.from.lon, leg.to.lat, leg.to.lon) < 30;
        text = same ? 'Change at ' + leg.fromName : 'Change at ' + leg.fromName + ' → ' + leg.toName;
        detail = same ? 'Same stop' : Math.max(1, Math.round(leg.time / 60)) + ' min walk';
        if (!same) walkTime += leg.time;
        maneuver = 'transfer';
      } else {
        walkTime += leg.time;
        text = 'Walk to ' + leg.toName;
        detail = Math.max(1, Math.round(leg.dist)) + ' m · ' + Math.max(1, Math.round(leg.time / 60)) + ' min' + (leg.role === 'end' && leg.from ? '' : '');
        maneuver = 'walk';
      }
      steps.push({ maneuver, text, detail, lat: leg.coords[0][0], lon: leg.coords[0][1], startDist: cum, endDist: cum + leg.dist, legIndex: li });
      cum += leg.dist;
    });
    pushPt([to.lat, to.lon]);
    steps.push({ maneuver: 'arrive', text: 'Arrive at ' + (to.name || 'destination'), detail: '', lat: to.lat, lon: to.lon, startDist: totalDist, endDist: totalDist });

    return { mode: 'transit', legs, steps, coords, distance: totalDist, duration: totalTime, rides: rideCount,
      transfers: Math.max(0, rideCount - 1), walkOnly: false, walkTime, waitTime, departSec };
  }

  // Several sensible ways to make the trip, soonest arrival first.
  function transitOptions(lines, from, to, busNet, opts) {
    const o = Object.assign({}, opts); o.clock = o.clock || istanbulClock();
    const without = o.without || [];
    const tries = [{}, { boardPenalty: 30 }, { boardPenalty: 700 }, { boardPenalty: 1500 }, { without: without.concat('bus') }, { without: without.concat('ferry') }];
    const seen = new Set(), found = [];
    let error = null;
    for (const t of tries) {
      const res = routeTransit(lines, from, to, busNet, Object.assign({}, o, t));
      if (res.error) { error = error || res.error; continue; }
      const key = res.legs.filter(l => l.kind === 'ride').map(l => l.code + (l.operator || '') + '>' + l.to.name).join('|');
      if (seen.has(key)) continue;
      seen.add(key); found.push(res);
    }
    if (!found.length) return { error };
    found.sort((a, b) => a.duration - b.duration || a.rides - b.rides);
    // Leave out options that are much slower without being simpler or needing less walking.
    const quickest = found[0], usable = found.filter(f => f === quickest || (!f.walkOnly && f.walkTime <= Math.max(1200, quickest.walkTime + 420)));
    found.length = 0; found.push(...usable);
    const best = found[0], minRides = Math.min(...found.map(f => f.rides)), minWalk = Math.min(...found.map(f => f.walkTime));
    const list = found.filter(f => f === best || (f.duration <= best.duration * 1.8 + 600 && (f.rides === minRides || f.walkTime === minWalk || f.duration <= best.duration * 1.35 + 300))).slice(0, 4);
    list.forEach((f, i) => {
      f.label = i === 0 ? 'Fastest' : f.rides === minRides && best.rides > minRides ? 'Fewest changes' : f.walkTime === minWalk && best.walkTime - f.walkTime > 90 ? 'Less walking'
        : !f.legs.some(l => l.type === 'bus') && best.legs.some(l => l.type === 'bus') ? 'No bus' : 'Alternative';
    });
    return { options: list };
  }

  // Next timetable departures from every stop within `radius` metres, grouped by line and direction.
  function departuresNear(lines, busNet, lat, lon, radius, types, clock, perLine) {
    const tg = buildTransitGraph(lines, busNet), c = clock || istanbulClock(), rows = new Map();
    for (let h = 0; h < tg.H; h++) {
      const hub = tg.hubs[h];
      if (Math.abs(hub.lat - lat) > 0.01 || hav(hub.lat, hub.lon, lat, lon) > radius) continue;
      for (let occ = tg.hubFirstOcc[h]; occ !== -1; occ = tg.boardNext[occ]) {
        const p = tg.patterns[tg.occPattern[occ]];
        if (!p.days || types.indexOf(p.type) < 0 || tg.rideTo[occ] < 0) continue;
        const key = p.code + '|' + (p.operator || '') + '|' + p.headsign;
        let row = rows.get(key);
        if (!row) rows.set(key, row = { code: p.code, type: p.type, color: p.color, headsign: p.headsign, operator: p.operator || '', stop: hub.name, routeIdx: p.routeIdx, lineIdx: p.lineIdx, times: [] });
        row.times.push(...nextDepartures(p, tg.occSeq[occ], c.sec, c.day, perLine || 3).filter(t => t < c.sec + 20 * 3600));
      }
    }
    const list = Array.from(rows.values());
    list.forEach(r => { r.times = Array.from(new Set(r.times.map(t => Math.floor(t / 60) * 60))).sort((a, b) => a - b).slice(0, perLine || 3); });
    return list.filter(r => r.times.length).sort((a, b) => a.times[0] - b.times[0]);
  }

  window.IstanbulRouting = { hav, bearing, routeRoad, ensureRoads, routeTransit, transitOptions, departuresNear, istanbulClock, buildTransitGraph, transitStats: () => tgCache ? tgCache.stats : null, isEmptyRoadName: n => EMPTY_NAMES.has(n || '') };
})();
