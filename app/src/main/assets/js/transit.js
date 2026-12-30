/* İstanbul Offline — public transport browser (rail, Metrobüs, İETT buses, ferries). */
(function () {
  'use strict';
  const App = window.App, S = App.state, $ = App.$, icon = App.icon, esc = App.esc;
  const BUS_COLOR = '#E56B2F';

  function lineDetailHtml(line, idx) {
    const rows = line.stations.map((st, si) => {
      const g = App.findStationGroup(st.lat, st.lon, st.name, 280);
      const others = g ? g.lineIdx.filter(x => x !== idx) : [];
      const dots = others.map(x => '<span class="sdot" style="background:' + esc(S.lines[x].color) + '"></span>').join('');
      const small = !st.open ? '' : (st.hub ? '<small>Interchange station' + (others.length ? ' · ' + others.length + ' other line' + (others.length === 1 ? '' : 's') : '') + '</small>' : '');
      return '<button class="station-row' + (S.selectedStationKey === idx + ':' + si ? ' selected' : '') + '" data-station-line="' + idx + '" data-station-idx="' + si + '" style="--station-color:' + esc(line.color) + '">' +
        '<span class="station-rail"><span class="station-dot"></span></span>' +
        '<span class="station-info"><strong>' + esc(st.name) + (st.open ? '' : '<span class="soon">Coming soon</span>') + '</strong>' + small + '</span>' +
        '<span class="station-dots">' + dots + '</span></button>';
    }).join('');
    return '<div class="sheet-head"><div style="display:flex;align-items:center;gap:8px">' +
      '<button class="icon-btn" data-transit-back aria-label="Back to all lines">' + icon('chevron-left') + '</button>' +
      '<div><div class="eyebrow">LINE DETAILS</div><h2 style="font-size:19px">' + esc(line.typeLabel) + '</h2></div></div>' +
      '<button class="icon-btn" data-close="transit" aria-label="Close public transport">' + icon('close') + '</button></div>' +
      '<div class="line-hero">' + App.lineBadge(line.code, line.color, 'big') + '<div><div class="eyebrow">' + esc(line.typeLabel) + '</div>' +
      '<h2 style="font-size:19px;letter-spacing:-.03em;margin-top:2px">' + esc(line.name) + '</h2>' +
      '<div class="line-meta">' + line.stations.length + ' stations · ' + line.lengthKm + ' km · about ' + line.minutes + ' min end to end</div></div></div>' +
      '<div class="station-list">' + rows + '</div>' +
      '<div class="footer-note">Tap a station to find it on the map. Coloured dots mark other lines at the same interchange. The bold line on the map is this line.</div>';
  }

  // ---------- bus routes ----------
  const DAY_LABEL = ['Sundays', 'weekdays', 'weekdays', 'weekdays', 'weekdays', 'weekdays', 'Saturdays'];
  // Trips on a weekday, or on the busiest day for weekend-only routes.
  function tripsCount(p) { return p[5].length || Math.max(p[6].length, p[7].length); }
  function todayTimes(p) { const d = App.R.istanbulClock().day; return d === 0 ? p[7] : d === 6 ? p[6] : p[5]; }
  // Today's departures from the first stop, with the next one highlighted.
  function timesHtml(times, from) {
    const c = App.R.istanbulClock(), next = times.findIndex(t => t >= c.sec);
    if (!times.length) return '<div class="footer-note">No service on ' + DAY_LABEL[c.day] + ' in the timetable.</div>';
    return '<details class="times"' + (times.length <= 24 ? ' open' : '') + '><summary>' + icon('clock') + '<span><strong>' + (next >= 0 ? 'Next ' + times.slice(next, next + 3).map(App.clockText).join(' · ') : 'No more departures today') + '</strong><small>From ' + esc(from) + ' · ' + times.length + ' today (' + DAY_LABEL[c.day] + ')</small></span></summary><div class="time-grid">' +
      times.map((t, i) => '<span class="' + (i === next ? 'next' : next < 0 || i < next ? 'past' : '') + '">' + App.clockText(t) + '</span>').join('') + '</div></details>';
  }
  function everyText(p) {
    const arr = [p[5], p[6], p[7]].find(a => a.length > 1);
    if (!arr) return 'limited service';
    const mins = Math.max(1, Math.round((arr[arr.length - 1] - arr[0]) / (arr.length - 1) / 60));
    return 'every ~' + mins + ' min';
  }
  function busDirectionGroups(ri) {
    const bn = S.busNet, map = new Map();
    bn.patterns.forEach((p, pi) => {
      if (p[0] !== ri) return;
      const key = p[2] + '|' + p[1];
      let g = map.get(key);
      if (!g) { g = { headsign: p[1], dir: p[2], patterns: [] }; map.set(key, g); }
      g.patterns.push(pi);
    });
    const groups = Array.from(map.values());
    groups.forEach(g => {
      g.patterns.sort((a, b) => tripsCount(bn.patterns[b]) - tripsCount(bn.patterns[a]) || bn.patterns[a][3].length - bn.patterns[b][3].length);
      g.main = g.patterns[0]; g.trips = tripsCount(bn.patterns[g.main]);
    });
    groups.sort((a, b) => b.trips - a.trips || a.headsign.localeCompare(b.headsign, 'tr'));
    return groups;
  }
  function busListHtml() {
    const bn = S.busNet;
    if (!bn) return '<div class="footer-note">The bus network could not be loaded.</div>';
    const q = App.norm(S.busView.query || '');
    const byRoute = new Map();
    bn.patterns.forEach(p => {
      let g = byRoute.get(p[0]);
      if (!g) { g = { dirs: new Set(), trips: 0, first: p }; byRoute.set(p[0], g); }
      g.dirs.add(p[2] + '|' + p[1]); g.trips += tripsCount(p);
    });
    let rows = bn.routes.map((r, ri) => ({ r, ri, g: byRoute.get(ri) })).filter(x => x.g);
    if (q) rows = rows.filter(x => App.norm(x.r[0] + ' ' + x.r[1]).indexOf(q) >= 0);
    else rows.sort((a, b) => b.g.trips - a.g.trips);
    if (q) rows.sort((a, b) => (App.norm(b.r[0]) === q ? 1 : 0) - (App.norm(a.r[0]) === q ? 1 : 0));
    if (!rows.length) return '<div class="pick-empty">' + icon('bus') + '<div>No bus route found for “' + esc(S.busView.query) + '”.<br>Try a route number such as 15B or a destination name.</div></div>';
    const cap = q ? 120 : 80;
    const shown = rows.slice(0, cap);
    let html = '<div class="bus-list-count">' + rows.length + ' route' + (rows.length === 1 ? '' : 's') + (q ? ' found' : ' · most frequent first') + '</div>';
    html += shown.map(x => '<button class="line-card bus-card" data-bus-route="' + x.ri + '">' + App.lineBadge(x.r[0], BUS_COLOR, 'bus') +
      '<span class="line-info"><strong>' + esc(x.r[1] || 'Istanbul bus route') + '</strong><small>Bus · ' + x.g.dirs.size + ' direction' + (x.g.dirs.size === 1 ? '' : 's') + ' · ' + x.g.trips + ' trips a day</small></span>' + icon('chevron-right', 'chev') + '</button>').join('');
    if (rows.length > cap) html += '<div class="footer-note">Showing ' + cap + ' of ' + rows.length + ' routes. Type a bus number or destination above to narrow the list.</div>';
    return html;
  }
  function busDetailHtml(ri, pid) {
    const bn = S.busNet, route = bn.routes[ri], groups = busDirectionGroups(ri);
    if (!groups.length) return '';
    let sel = (pid != null && bn.patterns[pid] && bn.patterns[pid][0] === ri) ? pid : groups[0].main;
    let group = groups.find(g => g.patterns.indexOf(sel) >= 0) || groups[0];
    if (group.main !== sel) sel = group.main;
    const p = bn.patterns[sel], stops = p[3].map(si => bn.stops[si]);
    const mins = Math.max(1, Math.round((p[4][p[4].length - 1] || 0) / 60));
    const pills = groups.map(g => '<button class="dir-pill' + (g === group ? ' active' : '') + '" data-bus-pattern="' + g.main + '" title="Toward ' + esc(g.headsign) + '">Toward ' + esc(g.headsign) + '</button>').join('');
    const rows = stops.map((s, si) => '<button class="station-row bus-station' + (S.selectedStationKey === 'bus:' + si ? ' selected' : '') + '" data-bus-stop-index="' + si + '" style="--station-color:' + BUS_COLOR + '">' +
      '<span class="station-rail"><span class="station-dot"></span></span>' +
      '<span class="station-info"><strong>' + esc(s[0]) + '</strong>' + (s[3] ? '<small>Direction: ' + esc(s[3]) + '</small>' : '') + '</span>' +
      '<span class="station-dots">' + (si === 0 ? '<span class="bus-tag">Board</span>' : si === stops.length - 1 ? '<span class="bus-tag">Last stop</span>' : '') + '</span></button>').join('');
    return '<div class="sheet-head"><div style="display:flex;align-items:center;gap:8px">' +
      '<button class="icon-btn" data-transit-back aria-label="Back to bus routes">' + icon('chevron-left') + '</button>' +
      '<div><div class="eyebrow">BUS ROUTE</div><h2 style="font-size:19px">İETT bus</h2></div></div>' +
      '<button class="icon-btn" data-close="transit" aria-label="Close public transport">' + icon('close') + '</button></div>' +
      '<div class="line-hero">' + App.lineBadge(route[0], BUS_COLOR, 'big bus') + '<div><div class="eyebrow">BUS</div>' +
      '<h2 style="font-size:18px;letter-spacing:-.03em;margin-top:2px">' + esc(route[1] || route[0]) + '</h2>' +
      '<div class="line-meta">' + stops.length + ' stops · about ' + mins + ' min end to end · ' + everyText(p) + '</div></div></div>' +
      '<div class="dir-scroll" aria-label="Directions">' + pills + '</div>' +
      '<div class="dir-summary"><strong>Toward ' + esc(group.headsign) + '</strong><small>' + stops.length + ' stops · ' + group.trips + ' trips a day</small></div>' +
      timesHtml(todayTimes(p), stops[0][0]) +
      '<div class="station-list">' + rows + '</div>' +
      '<div class="footer-note">Tap a stop to find it on the map. The orange line on the map is this direction. Bus times use the offline İETT timetable; traffic can change them.</div>';
  }
  function focusBusPattern(pid) {
    const bn = S.busNet, p = bn.patterns[pid]; if (!p) return;
    const route = bn.routes[p[0]] || ['Bus', ''];
    const stops = p[3].map(si => { const s = bn.stops[si]; return { name: s[0], lat: s[1], lon: s[2] }; });
    App.setFocusBus({ code: route[0], color: BUS_COLOR, coords: stops.map(s => [s.lon, s.lat]), stops });
    requestAnimationFrame(() => App.fitCoords(stops.map(s => [s.lat, s.lon]), { maxZoom: 13.2, duration: 700 }));
  }
  // ---------- ferries ----------
  function ferryPatterns(li) {
    const fn = S.ferryNet, d = App.R.istanbulClock().day, n = p => p[4][p[5][d]].length;
    const all = fn.patterns.map((p, i) => ({ p, i })).filter(x => x.p[0] === li).sort((a, b) => n(b.p) - n(a.p) || b.p[2].length - a.p[2].length);
    return all;
  }
  function ferryListHtml() {
    const fn = S.ferryNet; if (!fn) return '';
    const d = App.R.istanbulClock().day, ops = [...new Set(fn.lines.map(l => l.operator))];
    return ops.map(op => {
      const rows = fn.lines.map((l, i) => ({ l, i })).filter(x => x.l.operator === op)
        .map(x => { const ps = fn.patterns.filter(p => p[0] === x.i); return Object.assign(x, { today: ps.reduce((s, p) => s + p[4][p[5][d]].length, 0), stops: Math.max(...ps.map(p => p[2].length)) }); }).sort((a, b) => b.today - a.today);
      return '<div class="list-label">' + esc(op) + ' <span>' + rows.length + ' line' + (rows.length === 1 ? '' : 's') + '</span></div>' + rows.map(x => '<button class="line-card pier-card" data-ferry-line="' + x.i + '"><span class="place-icon g-transit">' + icon('ferry') + '</span><span class="line-info"><strong>' + esc(x.l.name) + '</strong><small>' + (x.today ? x.today + ' sailings today' : 'No sailings today') + ' · ' + x.stops + ' piers</small></span>' + icon('chevron-right', 'chev') + '</button>').join('');
    }).join('');
  }
  function ferryDetailHtml(li, pi) {
    const fn = S.ferryNet, line = fn.lines[li], all = ferryPatterns(li), p = fn.patterns[pi], stops = p[2].map(i => fn.stops[i]);
    const pills = all.length < 2 ? '' : '<div class="dir-scroll" aria-label="Directions">' + all.map(x => { const ids = x.p[2]; return '<button class="dir-pill' + (x.i === pi ? ' active' : '') + '" data-ferry-pattern="' + x.i + '">' + esc(fn.stops[ids[0]][0] + ' → ' + fn.stops[ids[ids.length - 1]][0]) + (ids.length > 2 ? ' · ' + ids.length + ' piers' : '') + '</button>'; }).join('') + '</div>';
    const rows = stops.map((s, i) => '<button class="station-row bus-station' + (S.selectedStationKey === 'ferry:' + i ? ' selected' : '') + '" data-ferry-stop="' + i + '" style="--station-color:' + line.color + '"><span class="station-rail"><span class="station-dot"></span></span><span class="station-info"><strong>' + esc(s[0]) + '</strong></span><span class="station-dots"><span class="near-dist">' + (i ? '+' + Math.round(p[3][i] / 60) + ' min' : 'Board') + '</span></span></button>').join('');
    return '<div class="sheet-head"><div style="display:flex;align-items:center;gap:8px"><button class="icon-btn" data-transit-back aria-label="Back to ferries">' + icon('chevron-left') + '</button>' +
      '<div><div class="eyebrow">FERRY LINE</div><h2 style="font-size:19px">' + esc(line.operator) + '</h2></div></div><button class="icon-btn" data-close="transit" aria-label="Close public transport">' + icon('close') + '</button></div>' +
      '<div class="line-hero"><span class="place-icon g-transit">' + icon('ferry') + '</span><div><h2 style="font-size:18px;letter-spacing:-.03em">' + esc(line.name) + '</h2><div class="line-meta">' + stops.length + ' piers · about ' + Math.round(p[3][p[3].length - 1] / 60) + ' min</div></div></div>' +
      pills + timesHtml(p[4][p[5][App.R.istanbulClock().day]], stops[0][0]) + '<div class="station-list">' + rows + '</div>' +
      '<div class="footer-note">Times come from the İBB ferry timetable that ran to the end of 2024. Season changes and bad weather affect ferries, so check the board at the pier.</div>';
  }
  function openFerryLine(li, pi) {
    const fn = S.ferryNet; if (!fn || S.nav.active || !fn.lines[li]) return;
    const sel = pi != null ? pi : ferryPatterns(li)[0].i, p = fn.patterns[sel], line = fn.lines[li];
    App.clearFocusLine();
    S.transitVisible = true; S.transitFilter = 'ferry'; S.transitView = 'ferry'; S.transitLine = null; S.selectedStationKey = null;
    S.ferryView.lineIdx = li; S.ferryView.patternIdx = sel;
    App.openSheet('transit'); renderTransitSheet();
    const el = $('#transitContent'); if (el) el.scrollTop = 0;
    App.setFocusBus({ code: 'Ferry', color: line.color, coords: p[6].map(c => [c[1], c[0]]), stops: p[2].map(i => ({ name: fn.stops[i][0], lat: fn.stops[i][1], lon: fn.stops[i][2] })) });
    requestAnimationFrame(() => App.fitCoords(p[6], { maxZoom: 13.6, duration: 700 }));
  }
  function openBusRouteSheet(codeOrIdx, pid) {
    const bn = S.busNet; if (!bn || S.nav.active) return;
    let ri = typeof codeOrIdx === 'number' ? codeOrIdx : bn.routes.findIndex(r => r[0].toLowerCase() === String(codeOrIdx).toLowerCase());
    if (ri < 0 || ri >= bn.routes.length) return;
    const groups = busDirectionGroups(ri); if (!groups.length) return;
    const sel = (pid != null && bn.patterns[pid] && bn.patterns[pid][0] === ri) ? pid : groups[0].main;
    App.clearFocusLine();
    S.transitVisible = true; S.transitFilter = 'bus'; S.transitView = 'bus'; S.transitLine = null; S.selectedStationKey = null;
    S.busView.routeIdx = ri; S.busView.patternIdx = sel;
    App.openSheet('transit');
    renderTransitSheet();
    const el = $('#transitContent'); if (el) el.scrollTop = 0;
    focusBusPattern(sel);
    App.applyMapState();
  }

  function listHtml() {
    const lines = S.lines, filter = S.transitFilter;
    let html = '<div class="sheet-head"><div><div class="eyebrow">PUBLIC TRANSPORT</div><h2>Get around Istanbul</h2></div>' +
      '<button class="icon-btn" data-close="transit" aria-label="Close public transport">' + icon('close') + '</button></div>' +
      '<p class="sheet-sub">' + lines.length + ' rail &amp; Metrobüs lines, ' + (S.busNet ? S.busNet.routes.length : S.bus.routes.length || 793) + ' İETT bus routes and ' + (S.ferryNet ? S.ferryNet.lines.length : 0) + ' ferry lines — stored on your phone.</p>' +
      '<div class="transit-tools"><div class="filter-chips">' +
      App.FILTERS.map(f => '<button class="fchip' + (filter === f.id ? ' active' : '') + '" data-filter="' + f.id + '">' + esc(f.label) + '</button>').join('') +
      '</div><label class="switch"><input type="checkbox" id="busToggle"' + (S.busStops ? ' checked' : '') + '><span></span>Bus stops</label></div>';

    if (filter === 'bus') {
      html += '<div class="bus-search">' + icon('search') + '<input id="busRouteSearch" type="search" autocomplete="off" spellcheck="false" enterkeyhint="search" placeholder="Type a bus number, e.g. 15B" value="' + esc(S.busView.query || '') + '"></div>';
      html += '<div id="busRouteList">' + busListHtml() + '</div>';
      html += '<div class="footer-note">Bus routes come from the İETT timetable. Open a route to see each direction and its stops. The journey planner uses these buses together with metro, Marmaray, tram and Metrobüs.</div>';
    } else if (filter === 'ferry') {
      html += ferryListHtml();
      html += '<div class="list-label">Ferry piers <span>' + S.piers.length + ' piers</span></div>';
      html += S.piers.map((p, i) => '<button class="line-card pier-card" data-pier="' + i + '"><span class="place-icon g-transit">' + icon('ferry') + '</span><span class="line-info"><strong>' + esc(p.name) + '</strong><small>Ferry pier · Tap for the next departures</small></span>' + icon('chevron-right', 'chev') + '</button>').join('');
      html += '<div class="footer-note">The journey planner uses these ferries together with metro, Marmaray, tram, Metrobüs and buses.</div>';
    } else {
      const types = filter === 'all' ? App.TYPE_ORDER : [filter];
      types.forEach(tp => {
        const group = lines.map((l, i) => ({ l, i })).filter(x => x.l.type === tp);
        if (!group.length) return;
        html += '<div class="list-label">' + esc(App.TYPE_LABEL[tp] || tp) + ' <span>' + group.length + ' line' + (group.length === 1 ? '' : 's') + '</span></div>';
        html += group.map(({ l, i }) => '<button class="line-card" data-line="' + i + '">' + App.lineBadge(l.code, l.color) +
          '<span class="line-info"><strong>' + esc(l.name) + '</strong><small>' + esc(l.typeLabel) + ' · ' + l.stations.length + ' stations · ~' + l.minutes + ' min end to end</small></span>' + icon('chevron-right', 'chev') + '</button>').join('');
      });
      if (filter === 'all') html += '<div class="footer-note">Tap a line to see every station. Choose <strong>Bus</strong> for İETT bus routes, <strong>Ferry</strong> for ferry lines and piers, or turn on <strong>Bus stops</strong> to see street-level stops.</div>';
    }
    return html;
  }

  function renderTransitSheet() {
    const el = $('#transitContent'); if (!el) return;
    if (S.transitView === 'ferry' && S.ferryNet && S.ferryView.lineIdx != null) el.innerHTML = ferryDetailHtml(S.ferryView.lineIdx, S.ferryView.patternIdx);
    else if (S.transitView === 'bus' && S.busNet && S.busView.routeIdx != null) el.innerHTML = busDetailHtml(S.busView.routeIdx, S.busView.patternIdx);
    else if (S.transitView === 'detail' && S.transitLine != null && S.lines[S.transitLine]) el.innerHTML = lineDetailHtml(S.lines[S.transitLine], S.transitLine);
    else {
      el.innerHTML = listHtml();
      const chips = el.querySelector('.filter-chips'), act = chips && chips.querySelector('.fchip.active');
      if (chips && act) requestAnimationFrame(() => { chips.scrollLeft += act.getBoundingClientRect().left - chips.getBoundingClientRect().left - 72; });
    }
  }
  function renderBusList() { const el = $('#busRouteList'); if (el) el.innerHTML = busListHtml(); }

  function openTransitLine(idx) {
    if (idx == null || idx < 0 || idx >= S.lines.length) return;
    S.transitVisible = true; S.transitFilter = 'all'; S.transitView = 'detail'; S.transitLine = idx; S.selectedStationKey = null;
    App.setFocusLine(idx);
    renderTransitSheet();
    const el = $('#transitContent'); if (el) el.scrollTop = 0;
    App.applyMapState();
    const line = S.lines[idx];
    requestAnimationFrame(() => App.fitCoords(line.geo, { maxZoom: 13, duration: 750 }));
  }

  function openTransitSheet(opts) {
    const o = opts || {};
    if (S.nav.active) return;
    if (o.backToList) {
      S.transitView = 'list'; S.transitLine = null; S.selectedStationKey = null;
      App.clearFocusLine(); renderTransitSheet(); App.applyMapState();
      const el = $('#transitContent'); if (el) el.scrollTop = 0;
      return;
    }
    S.transitVisible = true;
    if (o.line != null && S.lines[o.line]) {
      S.transitFilter = 'all'; S.transitView = 'detail'; S.transitLine = o.line; S.selectedStationKey = null;
      App.openSheet('transit');
      App.setFocusLine(o.line);
      renderTransitSheet();
      const el = $('#transitContent'); if (el) el.scrollTop = 0;
      const line = S.lines[o.line];
      requestAnimationFrame(() => App.fitCoords(line.geo, { maxZoom: 13, duration: 750 }));
    } else {
      S.transitFilter = o.filter || 'all'; S.transitView = 'list'; S.transitLine = null; S.selectedStationKey = null;
      if (!o.keepQuery) S.busView.query = '';
      App.clearFocusLine();
      App.openSheet('transit');
      renderTransitSheet();
      const el = $('#transitContent'); if (el) el.scrollTop = 0;
    }
    App.applyMapState();
  }

  function onTransitClick(e) {
    if (e.target.closest('[data-close]')) { App.closeSheets(); return; }
    if (e.target.closest('[data-transit-back]')) { openTransitSheet({ backToList: true }); return; }
    const fchip = e.target.closest('[data-filter]');
    if (fchip) {
      S.transitFilter = fchip.dataset.filter; S.transitView = 'list'; S.transitLine = null; S.selectedStationKey = null;
      S.busView.query = '';
      App.clearFocusLine(); renderTransitSheet(); App.applyMapState();
      const el = $('#transitContent'); if (el) el.scrollTop = 0;
      return;
    }
    const ferryBtn = e.target.closest('[data-ferry-line]');
    if (ferryBtn) { openFerryLine(+ferryBtn.dataset.ferryLine); return; }
    const ferryDir = e.target.closest('[data-ferry-pattern]');
    if (ferryDir) { openFerryLine(S.ferryView.lineIdx, +ferryDir.dataset.ferryPattern); return; }
    const ferryStop = e.target.closest('[data-ferry-stop]');
    if (ferryStop) {
      const i = +ferryStop.dataset.ferryStop, s = S.ferryNet.stops[S.ferryNet.patterns[S.ferryView.patternIdx][2][i]];
      S.selectedStationKey = 'ferry:' + i;
      Array.from(document.querySelectorAll('#transitContent .bus-station')).forEach(r => r.classList.toggle('selected', r === ferryStop));
      App.fitCoords([[s[1], s[2]]], { maxZoom: 15, duration: 650 }); return;
    }
    const busBtn = e.target.closest('[data-bus-route]');
    if (busBtn) { openBusRouteSheet(+busBtn.dataset.busRoute); return; }
    const dirBtn = e.target.closest('[data-bus-pattern]');
    if (dirBtn) {
      const pid = +dirBtn.dataset.busPattern;
      S.busView.patternIdx = pid; S.selectedStationKey = null;
      renderTransitSheet();
      const el = $('#transitContent'); if (el) el.scrollTop = 0;
      focusBusPattern(pid);
      return;
    }
    const busStopBtn = e.target.closest('[data-bus-stop-index]');
    if (busStopBtn) {
      const pid = S.busView.patternIdx, bn = S.busNet;
      if (!bn || pid == null || !bn.patterns[pid]) return;
      const si = +busStopBtn.dataset.busStopIndex, stopIdx = bn.patterns[pid][3][si], s = bn.stops[stopIdx];
      if (!s) return;
      S.selectedStationKey = 'bus:' + si;
      Array.from(document.querySelectorAll('#transitContent .bus-station')).forEach(r => r.classList.toggle('selected', r === busStopBtn));
      App.fitCoords([[s[1], s[2]]], { maxZoom: 15.2, duration: 650 });
      return;
    }
    const lineBtn = e.target.closest('[data-line]');
    if (lineBtn) { openTransitLine(+lineBtn.dataset.line); return; }
    const pierBtn = e.target.closest('[data-pier]');
    if (pierBtn) { const p = S.piers[+pierBtn.dataset.pier]; if (p) App.openPierSheet(p); return; }
    const stBtn = e.target.closest('[data-station-line]');
    if (stBtn) {
      const li = +stBtn.dataset.stationLine, si = +stBtn.dataset.stationIdx, line = S.lines[li], st = line.stations[si];
      if (!st) return;
      S.selectedStationKey = li + ':' + si;
      Array.from(document.querySelectorAll('#transitContent .station-row')).forEach(r => r.classList.toggle('selected', r === stBtn));
      App.fitCoords([[st.lat, st.lon]], { maxZoom: 14.3, duration: 650 });
    }
  }

  function onTransitChange(e) {
    if (e.target && e.target.id === 'busToggle') {
      S.busStops = !!e.target.checked;
      App.applyMapState();
      if (S.busStops) {
        if (S.map.getZoom() < 12.8) S.map.easeTo({ zoom: 13.4, duration: 650, essential: true });
        App.showToast('Bus stops appear from zoom 13', 2000);
      }
    }
  }
  function onTransitInput(e) {
    if (e.target && e.target.id === 'busRouteSearch') { S.busView.query = e.target.value; renderBusList(); }
  }

  App.openTransitSheet = openTransitSheet;
  App.openTransitLine = openTransitLine;
  App.openBusRouteSheet = openBusRouteSheet;
  App.openFerryLine = openFerryLine;
  App.renderTransitSheet = renderTransitSheet;

  const host = $('#transitContent');
  if (host) { host.addEventListener('click', onTransitClick); host.addEventListener('change', onTransitChange); host.addEventListener('input', onTransitInput); }
})();
