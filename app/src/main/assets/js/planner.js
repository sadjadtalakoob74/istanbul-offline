/* İstanbul Offline — route planner sheet and route drawing on the map. */
(function () {
  'use strict';
  const App = window.App, S = App.state, $ = App.$, $$ = App.$$, icon = App.icon, esc = App.esc;

  const RAIL = ['metro', 'marmaray', 'tram', 'funicular', 'cablecar'];
  const MODE_GROUPS = [['Metro & rail', RAIL], ['Metrobüs', ['metrobus']], ['Bus', ['bus']], ['Ferry', ['ferry']]];
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // `when` is Istanbul wall-clock text such as 2026-05-01T09:30, or null for now.
  function clockFor(when) {
    if (!when) return App.R.istanbulClock();
    const d = new Date(when + ':00Z');
    return { sec: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60, day: d.getUTCDay() };
  }
  function updateTransitTools() {
    const r = S.route, el = $('#transitOpts'); if (!el) return;
    el.hidden = r.mode !== 'transit';
    const c = r.when ? clockFor(r.when) : null;
    $('#whenLabel').textContent = c ? 'Leave ' + DAY_NAMES[c.day] + ' ' + App.clockText(c.sec) : 'Leave now';
    $('#whenField').classList.toggle('active', !!c); $('#whenReset').hidden = !c;
    $('#useChips').innerHTML = MODE_GROUPS.map((g, i) => { const on = !g[1].every(t => r.without.includes(t)); return '<button class="fchip' + (on ? ' active' : '') + '" data-use="' + i + '" aria-pressed="' + on + '">' + esc(g[0]) + '</button>'; }).join('');
  }

  function updateRouteForm() {
    updateTransitTools();
    const r = S.route;
    const fromEl = $('#fromLabel'), toEl = $('#toLabel');
    if (fromEl) { fromEl.textContent = r.from ? r.from.name : 'Choose start'; fromEl.classList.toggle('placeholder', !r.from); }
    if (toEl) { toEl.textContent = r.to ? r.to.name : 'Choose destination'; toEl.classList.toggle('placeholder', !r.to); }
    $$('#modeSeg [data-mode]').forEach(b => { const on = b.dataset.mode === r.mode; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
  }

  function routeKey(r) {
    const p = x => x ? Number(x.lat).toFixed(5) + ',' + Number(x.lon).toFixed(5) : '-';
    const when = r.mode !== 'transit' ? '' : (r.when || 'now' + Math.floor(Date.now() / 120000)) + '|' + r.without.join();
    return r.mode + '|' + p(r.from) + '|' + p(r.to) + '|' + when;
  }

  async function calculateRoute() {
    const r = S.route;
    if (!r.from || !r.to) { r.result = null; r.error = null; r.loading = false; renderRouteResult(); return; }
    const token = ++r.token, key = routeKey(r);
    r.loading = true; r.error = null; r.stage = r.mode === 'transit' ? 'Finding the best public transport connection…' : 'Preparing the offline street graph…';
    if (S.sheet === 'routes') renderRouteResult();
    const started = performance.now();
    try {
      let result, options = [];
      if (r.mode === 'transit') {
        await new Promise(res => setTimeout(res, 30)); // let the loading message appear
        const found = App.R.transitOptions(S.lines, r.from, r.to, S.busNet, { clock: clockFor(r.when), without: r.without });
        options = found.options || []; result = found.error ? found : options[0];
        const wait = 160 - (performance.now() - started);
        if (wait > 0) await new Promise(res => setTimeout(res, wait));
      } else {
        result = await App.R.routeRoad(r.mode, r.from, r.to, msg => {
          if (token !== r.token) return;
          r.stage = msg;
          const st = $('#routeStage'); if (st) st.textContent = msg;
        });
      }
      if (token !== r.token) return;
      r.loading = false;
      if (result && result.error) { r.error = result.error; r.result = null; r.options = []; }
      else {
        const finish = x => Object.assign({}, x, { from: Object.assign({}, r.from), to: Object.assign({}, r.to), mode: r.mode, key });
        r.options = options.map(finish); r.option = 0;
        r.result = r.options[0] || finish(result); r.resultKey = key;
      }
    } catch (err) {
      if (token !== r.token) return;
      r.loading = false; r.result = null; r.error = (err && err.message) ? err.message : 'Could not calculate a route. Please try again.';
      console.warn('Route error:', err);
    }
    if (token !== r.token) return;
    if (S.sheet === 'routes') { renderRouteResult(); if (r.result) showRouteOnMap(r.result); }
  }

  function renderLoading() {
    return '<div class="route-loading"><span class="spinner"></span><span id="routeStage">' + esc(S.route.stage || 'Finding the best route…') + '</span></div>';
  }
  function renderRouteError() {
    const r = S.route, modes = [['walk', 'Walk', 'walk'], ['drive', 'Drive', 'car'], ['transit', 'Transit', 'transit']].filter(m => m[0] !== r.mode);
    return '<div class="route-error"><div class="err-ic">' + icon('warning') + '</div><strong>No route found</strong><p>' + esc(r.error) + '</p>' +
      '<div style="display:flex;gap:7px;margin-top:13px;flex-wrap:wrap;justify-content:center"><button class="btn ghost small" data-action="retry">' + icon('route') + 'Try again</button>' +
      modes.map(m => '<button class="btn ghost small" data-action="try-' + m[0] + '">' + icon(m[2]) + m[1] + '</button>').join('') + '</div></div>';
  }
  function maneuverIcon(m) {
    return ({ start: 'navigation', straight: 'arrow-up', 'slight-right': 'slight-right', 'slight-left': 'slight-left', right: 'turn-right', left: 'turn-left', 'sharp-right': 'turn-right', 'sharp-left': 'turn-left', uturn: 'uturn', arrive: 'flag', walk: 'walk', ride: 'transit', transfer: 'swap' })[m] || 'arrow-up';
  }

  function transitLegsHtml(result) {
    let html = '<div class="legs">';
    result.legs.forEach(leg => {
      if (leg.kind === 'ride') {
        const toward = leg.headsign || leg.toName, about = leg.timed ? '' : '~';
        const routeLine = (leg.type === 'bus' ? 'Bus' : leg.type === 'ferry' ? leg.operator + ' ferry' : leg.typeLabel) + ' · toward ' + toward + (leg.type === 'bus' && leg.lineName ? ' · ' + leg.lineName : '');
        html += '<div class="leg"><div class="leg-rail">' + App.lineBadge(leg.code, leg.color, leg.type === 'bus' ? 'bus' : '') + '</div><div class="leg-main">' +
          '<div class="leg-title">' + esc(leg.from.name) + icon('arrow-right') + esc(leg.to.name) + '</div>' +
          '<div class="leg-time">' + about + App.clockText(leg.board) + ' – ' + about + App.clockText(leg.alight) + '</div>' +
          '<div class="leg-sub">' + leg.stops + (leg.stops === 1 ? ' stop' : ' stops') + ' · ~' + Math.max(1, Math.round(leg.rideTime / 60)) + ' min' + (leg.wait > 0 ? ' · wait ~' + Math.max(1, Math.round(leg.wait / 60)) + ' min' : '') + '</div>' +
          '<div class="leg-route">' + esc(routeLine) + '</div></div></div>';
      } else if (leg.kind === 'transfer') {
        const same = leg.sameStop || leg.fromName === leg.toName || App.R.hav(leg.from.lat, leg.from.lon, leg.to.lat, leg.to.lon) < 30;
        const title = same ? 'Change at ' + esc(leg.fromName) : 'Change at ' + esc(leg.fromName) + ' → ' + esc(leg.toName);
        const sub = same ? 'Same stop or right beside it' : (leg.time > 20 ? '~' + Math.max(1, Math.round(leg.time / 60)) + ' min · ' + Math.round(leg.dist) + ' m walk' : 'Follow the signs inside the station · ' + App.fmtDist(leg.dist));
        html += '<div class="leg"><div class="leg-rail"><span class="leg-dot transfer">' + icon('swap') + '</span></div><div class="leg-main">' +
          '<div class="leg-title">' + title + '</div>' +
          '<div class="leg-sub">' + sub + '</div></div></div>';
      } else {
        html += '<div class="leg"><div class="leg-rail"><span class="leg-dot walk">' + icon('walk') + '</span></div><div class="leg-main">' +
          '<div class="leg-title">Walk to ' + esc(leg.toName) + '</div>' +
          '<div class="leg-sub">' + App.fmtDist(leg.dist) + ' · ~' + Math.max(1, Math.round(leg.time / 60)) + ' min</div></div></div>';
      }
    });
    return html + '</div>';
  }

  function roadStepsHtml(result) {
    return '<ol class="steps-list">' + result.steps.map(st => {
      const sub = st.maneuver === 'arrive' ? '' : App.fmtDist(st.distance) + ' · ' + App.fmtDur(st.duration);
      return '<li><span class="step-ic">' + icon(maneuverIcon(st.maneuver)) + '</span><span class="step-text"><strong>' + esc(st.text) + '</strong>' + (sub ? '<small>' + sub + '</small>' : '') + '</span></li>';
    }).join('') + '</ol>';
  }

  function optionsHtml() {
    const r = S.route; if (r.options.length < 2) return '';
    return '<div class="opt-row" role="listbox" aria-label="Route options">' + r.options.map((o, i) => {
      const rides = o.legs.filter(l => l.kind === 'ride');
      return '<button class="opt-card' + (i === r.option ? ' active' : '') + '" role="option" aria-selected="' + (i === r.option) + '" data-option="' + i + '"><small>' + esc(o.label) + '</small><strong>' + App.fmtDur(o.duration) + '</strong><span class="opt-badges">' +
        (rides.length ? rides.map(l => App.lineBadge(l.code, l.color, 'bus')).join('') : icon('walk')) + '</span></button>';
    }).join('') + '</div>';
  }
  function chooseOption(i) {
    const r = S.route; if (!r.options[i]) return;
    r.option = i; r.result = r.options[i];
    const row = $('.opt-row'), left = row ? row.scrollLeft : 0;
    renderRouteResult(); const row2 = $('.opt-row'); if (row2) row2.scrollLeft = left;
    showRouteOnMap(r.result);
  }

  function renderRouteResult() {
    const el = $('#routeResult'); if (!el) return;
    const r = S.route;
    if (r.loading) { el.innerHTML = renderLoading(); return; }
    if (r.error) { el.innerHTML = renderRouteError(); return; }
    if (!r.result) {
      el.innerHTML = '<div class="route-loading"><span>' + (r.from && r.to ? 'Ready to find the best route.' : 'Choose a start and a destination.') + '</span></div>' +
        (r.from && r.to ? '<button class="btn primary" style="width:100%" data-action="retry">' + icon('route') + 'Find route</button>' : '');
      return;
    }
    const res = r.result, dp = App.durParts(res.duration);
    let meta, body, note;
    if (res.mode === 'transit') {
      if (res.walkOnly) {
        meta = App.fmtDist(res.distance) + ' · walk · no vehicle needed';
        note = 'This trip is short enough to walk. Switch to Walk for street-by-street directions.';
      } else {
        const start = clockFor(r.when).sec, leave = res.departSec != null ? res.departSec : start;
        meta = 'Arrive ' + App.clockText(leave + res.duration) + ' · ' + App.fmtDist(res.distance) + ' · ' + res.rides + ' ride' + (res.rides === 1 ? '' : 's') + (res.transfers ? ' · ' + res.transfers + ' transfer' + (res.transfers === 1 ? '' : 's') : ' · direct');
        note = 'Bus, Metrobüs and ferry times come from the offline timetables. Times marked ~ are estimates for rail. Traffic, weather and delays can change them.' + (res.legs.some(l => l.type === 'ferry') ? ' The ferry timetable ran to the end of 2024, so check the pier board.' : '');
      }
      body = transitLegsHtml(res);
    } else {
      const via = res.steps.find(st => st.road && st.maneuver !== 'arrive');
      meta = App.fmtDist(res.distance) + ' · ' + Math.max(0, res.steps.length - 1) + ' steps' + (via ? ' · via ' + via.road : '');
      body = roadStepsHtml(res);
      note = res.mode === 'drive' ? 'Driving time is an estimate from map data. It does not include live traffic, turn restrictions or closures.' : 'Walking time is an estimate. Paths, stairs, crossings and ferry links are not always available.';
    }
    el.innerHTML = (res.mode === 'transit' ? optionsHtml() : '') + '<div class="route-summary"><div class="summary-main"><div class="time">' + esc(dp[0]) + '<small>' + esc(dp[1]) + '</small></div><div class="meta">' + esc(meta) + '</div></div>' +
      '<button class="btn primary" data-action="start-nav">' + icon(res.mode === 'transit' && res.walkOnly ? 'walk' : 'navigation') + (res.mode === 'transit' && !res.walkOnly ? 'Start journey' : res.mode === 'transit' ? 'Start walking' : 'Start') + '</button></div>' +
      body + '<div class="route-note">' + icon('info') + '<span>' + esc(note) + '</span></div>';
  }

  function showRouteOnMap(result, opts) {
    const o = opts || {}, map = S.map, S2 = S;
    const ride = [], walk = [];
    if (result.mode === 'transit') {
      result.legs.forEach(leg => {
        const coords = leg.coords.map(p => [p[1], p[0]]);
        const feat = { type: 'Feature', properties: { color: leg.kind === 'ride' ? leg.color : '#1E4F59' }, geometry: { type: 'LineString', coordinates: coords } };
        if (leg.kind === 'ride') ride.push(feat); else walk.push(feat);
      });
    } else {
      ride.push({ type: 'Feature', properties: { color: result.mode === 'drive' ? '#2E5BEA' : '#0D7480' }, geometry: { type: 'LineString', coordinates: result.coords.map(p => [p[1], p[0]]) } });
    }
    const sr = map.getSource('route-ride'), sw = map.getSource('route-walk');
    if (sr) sr.setData(App.fc(ride)); if (sw) sw.setData(App.fc(walk));

    clearRouteMarkers();
    [['start', result.from, 'A'], ['end', result.to, 'B']].forEach(([cls, pt, letter]) => {
      const el = document.createElement('div'); el.className = 'route-marker ' + cls; el.textContent = letter;
      const marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([pt.lon, pt.lat]).addTo(map);
      S2.routeMarkers.push(marker);
    });

    if (result.mode === 'transit') S2.transitFilter = 'all';
    if (o.syncState !== false) S2.transitVisible = result.mode === 'transit';
    S2.route.shownKey = result.key;
    if (App.setMapBounds) App.setMapBounds(true);
    App.applyMapState();
    if (o.fit !== false) {
      const coords = result.coords.concat([[result.from.lat, result.from.lon], [result.to.lat, result.to.lon]]);
      requestAnimationFrame(() => App.fitCoords(coords, { maxZoom: result.mode === 'transit' ? 14.4 : 15.2, duration: 750 }));
    }
  }

  function clearRouteMarkers() { S.routeMarkers.forEach(m => m.remove()); S.routeMarkers = []; }
  function clearRouteOnMap() {
    const map = S.map; if (!map) return;
    const sr = map.getSource('route-ride'), sw = map.getSource('route-walk');
    if (sr) sr.setData(App.emptyFC()); if (sw) sw.setData(App.emptyFC());
    clearRouteMarkers();
    S.route.shownKey = null;
    if (App.setMapBounds) App.setMapBounds(false);
  }

  function openRoutesSheet() {
    if (S.nav.active) return;
    if (S.sheet === 'routes') { App.closeSheets(); return; }
    App.openSheet('routes');
    App.clearFocusLine();
    if (S.transitVisible && S.route.mode !== 'transit') { S.transitVisible = false; App.applyMapState(); }
    updateRouteForm(); renderRouteResult();
    const r = S.route, key = routeKey(r);
    if (r.from && r.to) {
      if (r.result && r.resultKey === key && !r.loading) showRouteOnMap(r.result);
      else if (!r.loading) calculateRoute();
    }
  }

  function directionsTo(item) {
    const r = S.route;
    const dest = { name: item.name, lat: item.lat, lon: item.lon, type: item.type || 'place', group: item.group || '' };
    if (r.from && App.hav(r.from, dest) < 25) {
      r.from = S.userLocation ? { name: 'My location', lat: S.userLocation.lat, lon: S.userLocation.lon, type: 'current', group: 'transit' } : Object.assign({}, App.DEFAULT_FROM);
    }
    if (!r.from) r.from = Object.assign({}, App.DEFAULT_FROM);
    r.to = dest;
    App.closeSheets();
    App.openSheet('routes');
    App.clearFocusLine();
    updateRouteForm();
    calculateRoute();
  }

  function directionsFrom(item) {
    const r = S.route, start = { name: item.name, lat: item.lat, lon: item.lon, type: item.type || 'place', group: item.group || '' };
    r.from = start;
    if (r.to && App.hav(r.to, start) < 25) r.to = null;
    App.closeSheets(); App.openSheet('routes'); App.clearFocusLine();
    updateRouteForm(); calculateRoute();
  }

  function swapEndpoints() {
    const r = S.route, tmp = r.from; r.from = r.to; r.to = tmp;
    updateRouteForm();
    if (S.sheet === 'routes' && r.from && r.to) calculateRoute();
  }

  function setRouteMode(mode) {
    const r = S.route; if (r.mode === mode) return;
    r.mode = mode; updateRouteForm();
    if (S.sheet === 'routes') calculateRoute();
  }

  function onRouteResultClick(e) {
    const opt = e.target.closest('[data-option]'); if (opt) { chooseOption(+opt.dataset.option); return; }
    const b = e.target.closest('[data-action]'); if (!b) return;
    const a = b.dataset.action;
    if (a === 'retry') calculateRoute();
    else if (a === 'start-nav') { if (App.startNavigation) App.startNavigation(); }
    else if (a === 'try-walk') setRouteMode('walk');
    else if (a === 'try-drive') setRouteMode('drive');
    else if (a === 'try-transit') setRouteMode('transit');
  }

  App.updateRouteForm = updateRouteForm;
  App.calculateRoute = calculateRoute;
  App.openRoutesSheet = openRoutesSheet;
  App.directionsTo = directionsTo;
  App.directionsFrom = directionsFrom;
  App.showRouteOnMap = showRouteOnMap;
  App.clearRouteOnMap = clearRouteOnMap;
  App.clearRouteMarkers = clearRouteMarkers;
  App.preparePlanner = function () { updateRouteForm(); renderRouteResult(); };

  $('#fromField').addEventListener('click', () => App.openPicker('from'));
  $('#toField').addEventListener('click', () => App.openPicker('to'));
  $('#swapBtn').addEventListener('click', swapEndpoints);
  $('#modeSeg').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) setRouteMode(b.dataset.mode); });
  $('#routeResult').addEventListener('click', onRouteResultClick);
  try { const saved = JSON.parse(localStorage.getItem('without') || '[]'); if (Array.isArray(saved)) S.route.without = saved; } catch (e) { /* ignore */ }
  $('#useChips').addEventListener('click', e => {
    const b = e.target.closest('[data-use]'); if (!b) return;
    const types = MODE_GROUPS[+b.dataset.use][1], r = S.route, off = types.every(t => r.without.includes(t));
    const next = off ? r.without.filter(t => !types.includes(t)) : r.without.concat(types);
    if (MODE_GROUPS.every(g => g[1].every(t => next.includes(t)))) { App.showToast('Keep at least one kind of transport'); return; }
    r.without = next; localStorage.setItem('without', JSON.stringify(next));
    updateRouteForm(); if (S.sheet === 'routes') calculateRoute();
  });
  $('#whenInput').addEventListener('click', e => {
    if (!e.target.value) { const d = new Date(Date.now() + 3 * 3600 * 1000); e.target.value = d.toISOString().slice(0, 16); }
    try { e.target.showPicker(); } catch (err) { /* the browser opens its own picker */ }
  });
  $('#whenInput').addEventListener('change', e => { S.route.when = e.target.value ? e.target.value.slice(0, 16) : null; updateRouteForm(); calculateRoute(); });
  $('#whenReset').addEventListener('click', () => { $('#whenInput').value = ''; S.route.when = null; updateRouteForm(); calculateRoute(); });
})();
