/* İstanbul Offline — turn-by-turn navigation with live GPS, off-route rerouting and a demo mode. */
(function () {
  'use strict';
  const App = window.App, S = App.state, $ = App.$;

  function freshNav() {
    return { active: false, route: null, geom: null, progress: 0, offset: 0, heading: 0, location: null, demo: false, demoUsed: false, demoTimer: null, demoStart: 0, demoStartProgress: 0, watchId: null, follow: true, arrived: false, gpsOk: null, gpsWarned: false, recalcBusy: false, lastRecalc: 0, lastCamera: 0 };
  }
  function navKey(mode, from, to) { return 'nav|' + mode + '|' + from.lat.toFixed(5) + ',' + from.lon.toFixed(5) + '|' + to.lat.toFixed(5) + ',' + to.lon.toFixed(5); }

  function prepareGeometry(route) {
    const coords = route.coords.map(p => [+p[0], +p[1]]);
    const from = [route.from.lat, route.from.lon], to = [route.to.lat, route.to.lon];
    if (!coords.length) { coords.push(from, to); }
    else {
      if (App.R.hav(coords[0][0], coords[0][1], from[0], from[1]) > 12) coords.unshift(from);
      const last = coords[coords.length - 1];
      if (App.R.hav(last[0], last[1], to[0], to[1]) > 12) coords.push(to);
    }
    const cum = [0];
    for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + App.R.hav(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
    return { coords, cum, total: cum[cum.length - 1] };
  }

  function nearestOnPolyline(geom, lat, lon) {
    const coords = geom.coords, cum = geom.cum;
    const cos = Math.cos(lat * Math.PI / 180);
    let best = Infinity, bestSeg = 0, bestT = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      const ax = (coords[i][1] - lon) * cos * 111320, ay = (coords[i][0] - lat) * 110540;
      const bx = (coords[i + 1][1] - lon) * cos * 111320, by = (coords[i + 1][0] - lat) * 110540;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx, py = ay + t * dy, d2 = px * px + py * py;
      if (d2 < best) { best = d2; bestSeg = i; bestT = t; }
    }
    return {
      progress: cum[bestSeg] + bestT * (cum[bestSeg + 1] - cum[bestSeg]), offset: Math.sqrt(best),
      heading: App.R.bearing(coords[bestSeg][0], coords[bestSeg][1], coords[bestSeg + 1][0], coords[bestSeg + 1][1]), seg: bestSeg
    };
  }

  function pointAlong(geom, dist) {
    const coords = geom.coords, cum = geom.cum, total = geom.total;
    const d = Math.max(0, Math.min(total, dist));
    let lo = 0, hi = coords.length - 1;
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
    const span = cum[hi] - cum[lo] || 1, t = (d - cum[lo]) / span;
    const a = coords[lo], b = coords[hi];
    return { lat: a[0] + (b[0] - a[0]) * t, lon: a[1] + (b[1] - a[1]) * t, heading: App.R.bearing(a[0], a[1], b[0], b[1]) };
  }

  function updateNavFollowUI() { const b = $('#navRecenter'); if (b) b.classList.toggle('hidden', S.nav.follow); }
  function setNavGpsChip() {
    const nv = S.nav, el = $('#navGps'); if (!el) return;
    if (nv.demo) { el.classList.remove('off'); el.innerHTML = '<span class="status-dot"></span>Demo'; }
    else if (nv.gpsOk === true) { el.classList.remove('off'); el.innerHTML = '<span class="status-dot"></span>GPS'; }
    else { el.classList.add('off'); el.innerHTML = '<span class="status-dot"></span>' + (nv.gpsOk === false ? 'GPS off' : 'GPS…'); }
  }

  function iconNameFor(m) {
    return ({ start: 'navigation', straight: 'arrow-up', 'slight-right': 'slight-right', 'slight-left': 'slight-left', right: 'turn-right', left: 'turn-left', 'sharp-right': 'turn-right', 'sharp-left': 'turn-left', uturn: 'uturn', arrive: 'flag', walk: 'walk', ride: 'transit', transfer: 'swap' })[m] || 'arrow-up';
  }

  function updateNavUI() {
    const nv = S.nav; if (!nv.active || !nv.route || !nv.geom) return;
    const r = nv.route, g = nv.geom, steps = r.steps || [];
    const modeLabel = r.mode === 'drive' ? 'DRIVING' : r.mode === 'walk' ? 'WALKING' : 'TRANSIT JOURNEY';
    const iconEl = $('#navIcon'), instrEl = $('#navInstruction'), subEl = $('#navSub'), modeEl = $('#navMode');
    if (nv.arrived) {
      modeEl.textContent = 'ARRIVED';
      instrEl.textContent = 'You have arrived';
      subEl.textContent = r.to.name || 'Destination';
      iconEl.innerHTML = App.icon('flag'); iconEl.style.background = '#2D9B6A';
      $('#navTime').textContent = '0 min'; $('#navDist').textContent = '0 m';
      updateNavFollowUI(); return;
    }
    const progress = Math.max(0, Math.min(g.total, nv.progress));
    const remaining = Math.max(0, g.total - progress);
    const fraction = g.total > 0 ? progress / g.total : 0;
    const remainTime = Math.max(0, r.duration * (1 - fraction));
    let current = 0;
    for (let i = 0; i < steps.length; i++) { if ((steps[i].startDist || 0) <= progress + 14) current = i; else break; }
    const next = steps[Math.min(current + 1, steps.length - 1)] || steps[current] || { maneuver: 'arrive', text: 'Arrive at destination', startDist: g.total };
    const distToNext = Math.max(0, (next.startDist || 0) - progress);
    modeEl.textContent = modeLabel;
    let ic = iconNameFor(next.maneuver), bg = '#0D6E78';
    if (next.maneuver === 'arrive') {
      instrEl.textContent = 'Arrive at destination';
      subEl.textContent = (r.to.name || '') + (distToNext > 8 ? ' · in ' + App.fmtDist(distToNext) : '');
      ic = 'flag'; bg = '#2D9B6A';
    } else if (next.maneuver === 'ride' && next.legIndex != null && r.legs && r.legs[next.legIndex] && steps[current] && (steps[current].maneuver === 'walk' || steps[current].maneuver === 'transfer')) {
      // While walking to a stop or changing between stops, show that step first and name the ride that follows.
      const cur = steps[current], lg = r.legs[next.legIndex];
      instrEl.textContent = cur.text;
      subEl.textContent = 'then ' + (lg.type === 'ferry' ? lg.operator + ' ferry' : lg.code + ' ' + (lg.type === 'bus' ? 'bus' : lg.typeLabel)) + (distToNext > 8 ? ' · in ' + App.fmtDist(distToNext) : '');
      ic = iconNameFor(cur.maneuver); bg = '#0D6E78';
    } else {
      instrEl.textContent = next.text;
      subEl.textContent = distToNext > 8 ? 'in ' + App.fmtDist(distToNext) : 'now';
      if (next.maneuver === 'ride' && next.legIndex != null && r.legs && r.legs[next.legIndex]) { const lg = r.legs[next.legIndex]; bg = lg.color; ic = lg.type === 'bus' ? 'bus' : lg.type === 'ferry' ? 'ferry' : 'transit'; }
    }
    iconEl.innerHTML = App.icon(ic); iconEl.style.background = bg;
    $('#navTime').textContent = remaining < 20 ? 'under 1 min' : App.fmtDur(remainTime);
    $('#navDist').textContent = App.fmtDist(remaining);
    updateNavFollowUI();
  }

  function stopTracking() {
    const nv = S.nav;
    if (nv.demoTimer) { clearInterval(nv.demoTimer); nv.demoTimer = null; }
    if (nv.watchId != null) { try { navigator.geolocation.clearWatch(nv.watchId); } catch (e) { /* ignore */ } nv.watchId = null; }
  }

  function onArrive() {
    const nv = S.nav; if (!nv.active || nv.arrived) return;
    nv.arrived = true; nv.demo = false; nv.progress = nv.geom.total;
    stopTracking();
    $('#navDemo').classList.remove('active'); $('#navDemo').disabled = true; $('#navDemo').innerHTML = App.icon('play') + 'Demo';
    $('#navEnd').textContent = 'Done'; nv.follow = true;
    setNavGpsChip(); updateNavUI();
    App.showToast('You have arrived', 2600);
    try { if (navigator.vibrate) navigator.vibrate(120); } catch (e) { /* ignore */ }
    S.map.easeTo({ center: [nv.route.to.lon, nv.route.to.lat], zoom: Math.max(S.map.getZoom(), 16), pitch: 0, bearing: 0, duration: 650, essential: true });
  }

  async function recalcNav(lat, lon) {
    const nv = S.nav; if (!nv.active || nv.recalcBusy || nv.demo) return;
    nv.recalcBusy = true; nv.lastRecalc = Date.now();
    const from = { name: 'Current location', lat: lat, lon: lon, type: 'current', group: 'transit' }, to = nv.route.to;
    try {
      let result;
      if (nv.route.mode === 'transit') result = App.R.routeTransit(S.lines, from, to, S.busNet, { without: S.route.without });
      else result = await App.R.routeRoad(nv.route.mode, from, to);
      if (S.nav !== nv || !nv.active) return;
      if (result && !result.error) {
        const updated = Object.assign({}, result, { from: from, to: to, mode: nv.route.mode, key: navKey(nv.route.mode, from, to) });
        nv.route = updated; nv.geom = prepareGeometry(updated); nv.progress = 0; nv.offset = 0; nv.arrived = false;
        App.showRouteOnMap(updated, { fit: false });
        updateNavUI();
        App.showToast('Route updated from your current location', 2200);
      }
    } catch (e) { console.warn('Navigation reroute failed:', e); }
    finally { if (S.nav === nv) nv.recalcBusy = false; }
  }

  function handleNavLocation(lat, lon, heading, fromGps, initial) {
    const nv = S.nav; if (!nv.active || !nv.geom || nv.arrived) return;
    const g = nv.geom;
    const hit = nearestOnPolyline(g, lat, lon);
    nv.location = [lat, lon];
    const mode = nv.route.mode, threshold = mode === 'drive' ? 65 : 90;
    // A transit journey is a guide, not turn-by-turn routing. Never recalculate it from GPS:
    // bus detours and station platforms would otherwise keep restarting the journey.
    if (fromGps && !nv.demo && mode !== 'transit' && hit.offset > threshold) {
      if (App.hav({ lat, lon }, nv.route.from) > 25) {
        if (!nv.recalcBusy && Date.now() - nv.lastRecalc > 7000) recalcNav(lat, lon);
        nv.offset = hit.offset;
        return; // do not treat an off-route point as progress or arrival
      }
    }
    nv.offset = hit.offset;
    nv.heading = (heading != null && isFinite(heading)) ? (heading >= 0 ? heading : hit.heading) : hit.heading;
    nv.progress = initial ? 0 : Math.max(0, Math.min(g.total, hit.progress));
    if (!initial && (g.total - nv.progress) < 8) { nv.progress = g.total; onArrive(); return; }
    updateNavUI();
    if (nv.follow && !initial) {
      const now = Date.now();
      if (now - nv.lastCamera > 520) {
        nv.lastCamera = now;
        const pos = pointAlong(g, nv.progress);
        S.map.easeTo({ center: [pos.lon, pos.lat], zoom: Math.max(S.map.getZoom(), mode === 'drive' ? 16.6 : 15.8), pitch: mode === 'drive' ? 38 : 0, bearing: mode === 'drive' ? nv.heading : 0, duration: 600, essential: true });
      }
    }
  }

  function startNavGps() {
    const nv = S.nav;
    if (!navigator.geolocation) { nv.gpsOk = false; setNavGpsChip(); return; }
    try {
      nv.watchId = navigator.geolocation.watchPosition(pos => {
        if (S.nav !== nv || !nv.active || nv.demo) return;
        const lat = +pos.coords.latitude, lon = +pos.coords.longitude;
        if (!(lat > 40.3 && lat < 41.7 && lon > 27.4 && lon < 30.3)) { nv.gpsOk = false; setNavGpsChip(); return; }
        nv.gpsOk = true; setNavGpsChip();
        App.acceptUserLocation(lat, lon);
        handleNavLocation(lat, lon, pos.coords.heading, true, false);
      }, err => {
        if (S.nav !== nv || !nv.active) return;
        nv.gpsOk = false; setNavGpsChip();
        if (err && err.code === 1 && !nv.gpsWarned) { nv.gpsWarned = true; App.showToast('Location permission is off. Tap Demo to preview navigation.', 3400); }
      }, { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 });
    } catch (e) { nv.gpsOk = false; setNavGpsChip(); }
  }

  function startNavigation() {
    const result = S.route.result;
    if (!result || S.nav.active) return;
    if ($('#picker').classList.contains('open')) App.closePicker();
    App.$$('.sheet.open').forEach(el => el.classList.remove('open'));
    $('#ui').classList.remove('sheet-open'); $('#scrim').classList.remove('show'); S.sheet = null; S.tab = 'map'; App.updateDock('map');
    if (App.clearFocusLine) App.clearFocusLine();

    const nv = freshNav(); S.nav = nv; nv.active = true;
    nv.route = result; nv.geom = prepareGeometry(result);
    nv.location = [nv.geom.coords[0][0], nv.geom.coords[0][1]]; nv.progress = 0; nv.follow = true;
    App.showRouteOnMap(result, { fit: false });
    $('#ui').classList.add('nav-active');
    $('#navEnd').textContent = 'End'; $('#navDemo').disabled = false; $('#navDemo').innerHTML = App.icon('play') + 'Demo'; $('#navDemo').classList.remove('active');
    setNavGpsChip(); updateNavFollowUI(); updateNavUI();
    const start = nv.geom.coords[0];
    S.map.easeTo({ center: [start[1], start[0]], zoom: Math.max(S.map.getZoom(), result.mode === 'drive' ? 16.2 : 15.9), pitch: result.mode === 'drive' ? 38 : 0, bearing: 0, duration: 650, essential: true });
    nv.lastCamera = Date.now();
    startNavGps();
  }

  function finishNavigation() {
    const nv = S.nav;
    stopTracking();
    nv.active = false;
    $('#ui').classList.remove('nav-active');
    $('#navDemo').classList.remove('active'); $('#navDemo').disabled = false; $('#navDemo').innerHTML = App.icon('play') + 'Demo'; $('#navEnd').textContent = 'End';
    App.clearRouteOnMap();
    // A demo position is not the user's real location, so remove the blue dot when the demo ends.
    if (nv.demoUsed && S.userMarker) { S.userMarker.remove(); S.userMarker = null; S.userLocation = null; }
    S.nav = freshNav();
    App.applyMapState(); App.updateDock('map');
    if (S.map) S.map.easeTo({ pitch: 0, bearing: 0, zoom: Math.max(S.map.getZoom(), 12), duration: 600, essential: true });
  }

  function tickDemo() {
    const nv = S.nav; if (!nv.active || !nv.demo || !nv.geom) return;
    const elapsed = (performance.now() - nv.demoStart) / 1000;
    const frac = Math.min(1, elapsed / 32); // a full journey preview takes about 32 seconds
    nv.progress = nv.demoStartProgress + frac * (nv.geom.total - nv.demoStartProgress);
    const pos = pointAlong(nv.geom, nv.progress);
    nv.location = [pos.lat, pos.lon]; nv.heading = pos.heading; nv.offset = 0;
    App.acceptUserLocation(pos.lat, pos.lon);
    if (nv.progress >= nv.geom.total - 0.5) { nv.progress = nv.geom.total; onArrive(); return; }
    updateNavUI();
    const now = Date.now(), mode = nv.route.mode;
    if (nv.follow && now - nv.lastCamera > 650) {
      nv.lastCamera = now;
      S.map.easeTo({ center: [pos.lon, pos.lat], zoom: Math.max(S.map.getZoom(), mode === 'drive' ? 16.5 : 15.8), pitch: mode === 'drive' ? 35 : 0, bearing: mode === 'drive' ? pos.heading : 0, duration: 600, essential: true });
    }
  }

  function toggleDemo() {
    const nv = S.nav, btn = $('#navDemo'); if (!nv.active || nv.arrived) return;
    if (nv.demo) {
      clearInterval(nv.demoTimer); nv.demoTimer = null; nv.demo = false;
      btn.classList.remove('active'); btn.innerHTML = App.icon('play') + 'Demo'; setNavGpsChip();
      App.showToast('Demo paused', 1500); return;
    }
    nv.demo = true; nv.demoUsed = true; nv.demoStart = performance.now(); nv.demoStartProgress = nv.progress; nv.follow = true; nv.gpsWarned = true;
    if (nv.watchId != null) { try { navigator.geolocation.clearWatch(nv.watchId); } catch (e) { /* ignore */ } nv.watchId = null; }
    btn.classList.add('active'); btn.innerHTML = App.icon('play') + 'Demo on'; setNavGpsChip();
    nv.demoTimer = setInterval(tickDemo, 160); tickDemo();
  }

  function onUserDrag() {
    const nv = S.nav; if (!nv.active || !nv.follow) return;
    nv.follow = false; updateNavFollowUI();
    App.showToast('Follow camera off. Tap Recenter to follow again.', 1900);
  }
  function recenter() {
    const nv = S.nav; if (!nv.active) return;
    nv.follow = true; updateNavFollowUI();
    const pos = nv.location ? { lat: nv.location[0], lon: nv.location[1], heading: nv.heading } : pointAlong(nv.geom, nv.progress);
    const mode = nv.route.mode;
    S.map.easeTo({ center: [pos.lon, pos.lat], zoom: Math.max(S.map.getZoom(), mode === 'drive' ? 16.6 : 15.8), pitch: mode === 'drive' ? 38 : 0, bearing: mode === 'drive' ? pos.heading : 0, duration: 600, essential: true });
  }

  Object.assign(App, { startNavigation, finishNavigation, onNavUserDrag: onUserDrag });
  App.debugNav = () => ({ active: S.nav.active, progress: S.nav.progress, total: S.nav.geom ? S.nav.geom.total : 0, arrived: S.nav.arrived, demo: S.nav.demo, instruction: $('#navInstruction') ? $('#navInstruction').textContent : '' });

  $('#navEnd').addEventListener('click', finishNavigation);
  $('#navDemo').addEventListener('click', toggleDemo);
  $('#navRecenter').addEventListener('click', recenter);
})();
