/* İstanbul Offline — core: state, helpers, map, search, explore and place sheets. */
(function () {
  'use strict';

  const R = window.IstanbulRouting;
  const App = window.App = {};
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const icon = (name, cls) => '<svg class="ic ' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hav = (a, b) => R.hav(a.lat, a.lon, b.lat, b.lon);
  const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;
  Object.assign(App, { R, $, $$, icon, esc, hav, isDesktop });

  const TYPE_LABEL = { metro: 'Metro', marmaray: 'Marmaray', metrobus: 'Metrobüs', tram: 'Tram', funicular: 'Funicular', cablecar: 'Cable car', ferry: 'Ferry' };
  const TYPE_ORDER = ['metro', 'marmaray', 'metrobus', 'tram', 'funicular', 'cablecar'];
  const FERRY_COLOR = '#1A8FB8';
  const FILTERS = [{ id: 'all', label: 'All' }, { id: 'metro', label: 'Metro' }, { id: 'tram', label: 'Tram' }, { id: 'metrobus', label: 'Metrobüs' }, { id: 'marmaray', label: 'Marmaray' }, { id: 'bus', label: 'Bus' }, { id: 'funicular', label: 'Funicular' }, { id: 'cablecar', label: 'Cable car' }, { id: 'ferry', label: 'Ferry' }];
  const MAX_BOUNDS_TIGHT = [[27.97, 40.74], [29.93, 41.49]], MAX_BOUNDS_WIDE = [[26.6, 39.3], [31.4, 42.7]];
  const EXPLORE_CATS = [{ id: 'all', label: 'All', icon: 'sparkles' }, { id: 'sight', label: 'Sights', icon: 'landmark' }, { id: 'hotel', label: 'Hotels', icon: 'hotel' }, { id: 'mosque', label: 'Mosques', icon: 'mosque' }, { id: 'museum', label: 'Museums', icon: 'museum' }, { id: 'park', label: 'Parks', icon: 'park' }, { id: 'shop', label: 'Shopping', icon: 'bag' }];
  const GROUP_META = { sight: { icon: 'landmark', label: 'Sight' }, hotel: { icon: 'hotel', label: 'Hotel' }, mosque: { icon: 'mosque', label: 'Mosque' }, museum: { icon: 'museum', label: 'Museum' }, park: { icon: 'park', label: 'Park' }, shop: { icon: 'bag', label: 'Shopping' }, transit: { icon: 'transit', label: 'Transit' }, civic: { icon: 'building', label: 'Civic place' }, culture: { icon: 'theater', label: 'Culture' }, bus: { icon: 'bus', label: 'Bus stop' } };
  const KIND_LABEL = { attraction: 'Attraction', museum: 'Museum', viewpoint: 'Viewpoint', gallery: 'Gallery', zoo: 'Zoo', theme_park: 'Theme park', aquarium: 'Aquarium', artwork: 'Public art', castle: 'Castle', monument: 'Monument', memorial: 'Memorial', ruins: 'Ruins', archaeological_site: 'Archaeological site', city_gate: 'City gate', fort: 'Fort', palace: 'Palace', tomb: 'Tomb', marketplace: 'Market', theatre: 'Theatre', university: 'University', hospital: 'Hospital', townhall: 'Town hall', library: 'Library', planetarium: 'Planetarium', conference_centre: 'Conference centre', park: 'Park', garden: 'Garden', marina: 'Marina', nature_reserve: 'Nature reserve', mall: 'Shopping centre', department_store: 'Department store', aerodrome: 'Airport', place_of_worship: 'Place of worship', ferry_terminal: 'Ferry pier', hotel: 'Hotel', hostel: 'Hostel', guest_house: 'Guest house', motel: 'Motel', apartment: 'Apartment', aparthotel: 'Aparthotel' };
  const DEFAULT_FROM = { name: 'Taksim Square', lat: 41.03702, lon: 28.98511, type: 'place', group: 'sight' };
  const DEFAULT_TO = { name: 'Hagia Sophia', lat: 41.00858, lon: 28.98017, type: 'place', group: 'sight' };
  Object.assign(App, { TYPE_LABEL, TYPE_ORDER, FILTERS, EXPLORE_CATS, GROUP_META, KIND_LABEL, DEFAULT_FROM, DEFAULT_TO });

  const state = App.state = {
    map: null, loaded: false, tab: 'map', sheet: null, category: 'all', currentPlace: null,
    lines: [], piers: [], ferryLanes: [], osmPlaces: [], curated: (window.IST_CURATED || []).map(p => Object.assign({ src: 'curated', kind: 'curated' }, p)),
    bus: { stops: [], routes: [] }, busNet: null, stationGroups: [], searchIndex: [],
    transitVisible: false, transitFilter: 'all', busStops: false, focusLine: null, focusBus: null, busView: { query: '', routeIdx: null, patternIdx: null }, ferryNet: null, ferryView: { lineIdx: null, patternIdx: null }, transitView: 'list', transitLine: null, selectedStationKey: null,
    exploreItems: [], carouselItems: [], markers: [], markerByKey: new Map(),
    route: { from: Object.assign({}, DEFAULT_FROM), to: Object.assign({}, DEFAULT_TO), mode: 'transit', without: [], when: null, options: [], option: 0, result: null, resultKey: null, shownKey: null, loading: false, error: null, stage: '', token: 0 },
    routeMarkers: [], pinMarker: null, pinReleasedAt: 0, userMarker: null, userLocation: null,
    picker: { mode: 'search', results: [], token: 0, debounce: null },
    toastTimer: null, creditsOpen: false,
    nav: { active: false, route: null, geom: null, progress: 0, offset: 0, heading: 0, location: null, demo: false, demoTimer: null, demoStart: 0, demoStartProgress: 0, watchId: null, follow: true, arrived: false, gpsOk: null, gpsWarned: false, recalcBusy: false, lastRecalc: 0, lastCamera: 0, drawToken: 0 }
  };

  // ---------- formatting + tiny helpers ----------
  function norm(s) {
    return String(s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function fmtDist(m) {
    if (!isFinite(m)) return '—';
    if (m < 60) return Math.max(0, Math.round(m)) + ' m';
    if (m < 1000) return (Math.round(m / 10) * 10) + ' m';
    const km = m / 1000;
    return (km < 10 ? km.toFixed(1) : Math.round(km)) + ' km';
  }
  function fmtDur(sec) {
    if (!isFinite(sec)) return '—';
    if (sec < 55) return Math.max(1, Math.round(sec)) + ' sec';
    if (sec < 3600) return Math.max(1, Math.round(sec / 60)) + ' min';
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h + ' h' + (m ? ' ' + m + ' min' : '');
  }
  function durParts(sec) {
    if (sec < 60) return [String(Math.max(1, Math.round(sec))), 'sec'];
    if (sec < 3600) return [String(Math.max(1, Math.round(sec / 60))), 'min'];
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return [h + ' h' + (m ? ' ' + m : ''), 'min'];
  }
  function badgeWide(code) { return code === 'Metrobüs' || code === 'Marmaray'; }
  function lineBadge(code, color, extra) { return '<span class="line-badge ' + (badgeWide(code) ? 'wide ' : '') + (extra || '') + '" style="background:' + esc(color) + '">' + esc(code) + '</span>'; }
  function placeKey(p) { return p.id || (p.src + ':' + p.name + ':' + Number(p.lat).toFixed(4) + ':' + Number(p.lon).toFixed(4)); }
  function fetchJson(url) { return fetch(url).then(r => { if (!r.ok) throw new Error('Could not load ' + url + ' (' + r.status + ')'); return r.json(); }); }
  function fc(features) { return { type: 'FeatureCollection', features: features || [] }; }
  Object.assign(App, { norm, fmtDist, fmtDur, durParts, badgeWide, lineBadge, placeKey, fetchJson, fc, emptyFC: () => fc([]) });

  function showToast(msg, ms) {
    const el = $('#toast'); if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2600);
  }
  App.showToast = showToast;
  const updateSplash = msg => { const el = $('#splashMsg'); if (el) el.textContent = msg; };
  function hideSplash() {
    const el = $('#splash'); if (!el) return;
    el.classList.add('hide');
    state.loaded = true;
    setTimeout(() => { el.style.display = 'none'; if (state.map) state.map.resize(); }, 650);
  }
  function showSplashError(msg) {
    const el = $('#splash'); if (!el) return;
    el.classList.add('error');
    $('#splashMsg').innerHTML = 'Could not start the app.<br>' + esc(msg) + '<br><br><button onclick="location.reload()" style="border:0;border-radius:12px;padding:10px 18px;background:#fff;color:#0B3A44;font:800 13px Manrope,sans-serif;cursor:pointer">Try again</button>';
  }

  // ---------- map ----------
  async function initMap() {
    const protocol = new pmtiles.Protocol();
    maplibregl.addProtocol('pmtiles', protocol.tile);
    const style = await fetchJson('map/style.json');
    if (App.isDark()) darkenStyle(style);
    const origin = location.origin;
    style.glyphs = style.glyphs.replace('__ORIGIN__', origin);
    style.sprite = (style.sprite || []).map(s => Object.assign({}, s, { url: s.url.replace('__ORIGIN__', origin) }));
    Object.values(style.sources || {}).forEach(src => {
      if (src.url) src.url = src.url.replace('__ORIGIN__', origin);
      if (src.tiles) src.tiles = src.tiles.map(t => t.replace('__ORIGIN__', origin));
    });
    return new Promise((resolve, reject) => {
      let done = false;
      const map = new maplibregl.Map({
        container: 'map', style, center: [28.9755, 41.0125], zoom: isDesktop() ? 11.5 : 11.2, minZoom: 9, maxZoom: 18,
        maxBounds: MAX_BOUNDS_TIGHT, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, renderWorldCopies: false
      });
      state.map = map;
      map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
      map.on('load', () => { if (done) return; done = true; resolve(map); });
      map.on('error', e => { console.warn('Map error:', e && e.error ? e.error.message : e); });
      map.on('click', onMapClick);
      bindLongPress(map);
      map.on('dragstart', () => { if (state.nav.active && App.onNavUserDrag) App.onNavUserDrag(); });
      setTimeout(() => { if (!done) reject(new Error('The offline map took too long to load.')); }, 35000);
    });
  }

  function addMapOverlays() {
    const map = state.map, S = state, dark = App.isDark(), ink = dark ? '#E6EDF2' : '#172632', pierInk = dark ? '#8FDCE4' : '#0B5560', halo = dark ? '#141C23' : '#FFFFFF';
    map.addSource('ferry-lanes', { type: 'geojson', data: fc(S.ferryLanes.map(lane => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: lane.map(p => [p[1], p[0]]) } }))) });
    map.addSource('bus-stops', { type: 'geojson', data: fc(S.bus.stops.map((s, i) => ({ type: 'Feature', properties: { idx: i, name: s[0] }, geometry: { type: 'Point', coordinates: [s[2], s[1]] } }))) });
    map.addSource('transit-lines', { type: 'geojson', data: fc(S.lines.map((l, i) => ({ type: 'Feature', properties: { idx: i, code: l.code, type: l.type, color: l.color }, geometry: { type: 'LineString', coordinates: l.geo.map(p => [p[1], p[0]]) } }))) });
    const stationFeatures = [];
    S.lines.forEach((l, li) => l.stations.forEach((st, si) => stationFeatures.push({ type: 'Feature', properties: { name: st.name, code: l.code, type: l.type, color: l.color, hub: st.hub ? 1 : 0, open: st.open ? 1 : 0, lat: st.lat, lon: st.lon, idx: si }, geometry: { type: 'Point', coordinates: [st.lon, st.lat] } })));
    map.addSource('transit-stations', { type: 'geojson', data: fc(stationFeatures) });
    map.addSource('piers', { type: 'geojson', data: fc(S.piers.map((p, i) => ({ type: 'Feature', properties: { idx: i, name: p.name, lat: p.lat, lon: p.lon }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }))) });
    map.addSource('focus-line', { type: 'geojson', data: fc([]) });
    map.addSource('focus-bus', { type: 'geojson', data: fc([]) });
    map.addSource('focus-bus-stops', { type: 'geojson', data: fc([]) });
    map.addSource('route-walk', { type: 'geojson', data: fc([]) });
    map.addSource('route-ride', { type: 'geojson', data: fc([]) });

    map.addLayer({ id: 'ferry-lanes-line', type: 'line', source: 'ferry-lanes', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': '#2E8FB5', 'line-dasharray': [1.2, 1.6], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 12, 1.4, 15, 2.2], 'line-opacity': 0.62 } });
    map.addLayer({ id: 'transit-lines-casing', type: 'line', source: 'transit-lines', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': 'rgba(255,255,255,0.92)', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2, 12, 6, 15, 9], 'line-opacity': 0.82 } });
    map.addLayer({ id: 'transit-lines', type: 'line', source: 'transit-lines', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 12, 3.4, 15, 5.6], 'line-opacity': 0.95 } });
    map.addLayer({ id: 'focus-line-casing', type: 'line', source: 'focus-line', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3.5, 12, 8.5, 15, 12.5], 'line-opacity': 0.95 } });
    map.addLayer({ id: 'focus-line', type: 'line', source: 'focus-line', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.2, 12, 5.6, 15, 8.2], 'line-opacity': 1 } });
    map.addLayer({ id: 'focus-bus-casing', type: 'line', source: 'focus-bus', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3.5, 12, 8.5, 15, 12.5], 'line-opacity': 0.95 } });
    map.addLayer({ id: 'focus-bus', type: 'line', source: 'focus-bus', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.2, 12, 5.6, 15, 8.2], 'line-opacity': 1 } });
    map.addLayer({ id: 'focus-bus-stops', type: 'circle', source: 'focus-bus-stops', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3.2, 15, 5.2], 'circle-color': '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2 } });
    const haloFilter = ['!=', ['get', 'open'], 0];
    map.addLayer({ id: 'transit-stations-halo', type: 'circle', source: 'transit-stations', minzoom: 10, filter: haloFilter, layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 6.2, 17, 8], 'circle-color': '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2.2, 'circle-opacity': 0.98 } });
    map.addLayer({ id: 'transit-stations', type: 'circle', source: 'transit-stations', minzoom: 10, filter: haloFilter, layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 1.4, 14, 2.5, 17, 3.2], 'circle-color': ['get', 'color'], 'circle-opacity': 0.98 } });
    map.addLayer({ id: 'transit-stations-unopened', type: 'circle', source: 'transit-stations', minzoom: 11, filter: ['==', ['get', 'open'], 0], layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3, 15, 5], 'circle-color': '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 1.8, 'circle-stroke-opacity': 0.6 } });
    map.addLayer({ id: 'transit-stations-label', type: 'symbol', source: 'transit-stations', minzoom: 11.6, filter: haloFilter, layout: { visibility: 'none', 'text-field': ['get', 'name'], 'text-font': ['noto_sans_bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 11.6, 8.5, 14, 10.5, 17, 12.5], 'text-offset': [0, 0.85], 'text-anchor': 'top', 'text-optional': true, 'text-padding': 4, 'text-max-width': 8 }, paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 2.2 } });
    map.addLayer({ id: 'piers-halo', type: 'circle', source: 'piers', minzoom: 10.5, layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10.5, 4, 15, 6.5], 'circle-color': '#fff', 'circle-stroke-color': '#0D6E78', 'circle-stroke-width': 2.2 } });
    map.addLayer({ id: 'piers', type: 'circle', source: 'piers', minzoom: 10.5, layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10.5, 1.5, 15, 2.8], 'circle-color': '#0D6E78' } });
    map.addLayer({ id: 'piers-label', type: 'symbol', source: 'piers', minzoom: 12.4, layout: { visibility: 'none', 'text-field': ['get', 'name'], 'text-font': ['noto_sans_bold'], 'text-size': 10, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-optional': true, 'text-padding': 4, 'text-max-width': 8 }, paint: { 'text-color': pierInk, 'text-halo-color': halo, 'text-halo-width': 2.2 } });
    map.addLayer({ id: 'bus-stops', type: 'circle', source: 'bus-stops', minzoom: 13, layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 2.2, 16, 4], 'circle-color': '#F0851E', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.2, 'circle-opacity': 0.92 } });
    map.addLayer({ id: 'route-walk-casing', type: 'line', source: 'route-walk', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': 'rgba(255,255,255,0.95)', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 5.5, 14, 8, 17, 11] } });
    map.addLayer({ id: 'route-walk-line', type: 'line', source: 'route-walk', layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#1E4F59', 'line-dasharray': [0.7, 1.6], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.6, 14, 3.6, 17, 4.8] } });
    map.addLayer({ id: 'route-ride-casing', type: 'line', source: 'route-ride', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': 'rgba(255,255,255,0.96)', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 6, 13, 9, 17, 13] } });
    map.addLayer({ id: 'route-ride', type: 'line', source: 'route-ride', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3.2, 13, 5.6, 17, 8.4] } });
    applyMapState();
  }

  function setVisible(id, on) {
    const map = state.map; if (!map || !map.getLayer(id)) return;
    map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }
  function applyMapState() {
    const map = state.map, S = state;
    if (!map || !map.getStyle() || !map.getLayer('transit-lines')) return;
    const vis = S.transitVisible, filter = S.transitFilter;
    const linesOn = vis && filter !== 'ferry' && filter !== 'bus';
    const typeFilter = (filter === 'all' || filter === 'ferry' || filter === 'bus') ? null : filter;
    ['transit-lines-casing', 'transit-lines', 'transit-stations-halo', 'transit-stations', 'transit-stations-unopened', 'transit-stations-label'].forEach(id => setVisible(id, linesOn));
    const lineLayers = ['transit-lines-casing', 'transit-lines', 'transit-stations-halo', 'transit-stations', 'transit-stations-unopened', 'transit-stations-label'];
    const expr = typeFilter ? ['==', ['get', 'type'], typeFilter] : null;
    lineLayers.forEach(id => { try { map.setFilter(id, expr); } catch (e) { /* layer not ready */ } });
    const ferryOn = vis && (filter === 'all' || filter === 'ferry');
    ['ferry-lanes-line', 'piers-halo', 'piers', 'piers-label'].forEach(id => setVisible(id, ferryOn));
    setVisible('bus-stops', vis && S.busStops);
    const focus = S.focusLine != null;
    setVisible('focus-line-casing', focus); setVisible('focus-line', focus);
    const busFocus = !!S.focusBus;
    ['focus-bus-casing', 'focus-bus', 'focus-bus-stops'].forEach(id => setVisible(id, busFocus));
    if (focus) {
      const line = S.lines[S.focusLine];
      map.setPaintProperty('focus-line', 'line-color', line.color);
      setVisible('transit-lines-casing', true); setVisible('transit-lines', true);
      if (!linesOn) { /* keep the focused line visible even if the overlay filter was Ferry */ }
      map.setPaintProperty('transit-lines', 'line-opacity', 0.16);
      map.setPaintProperty('transit-lines-casing', 'line-opacity', 0.3);
      map.setPaintProperty('transit-stations-label', 'text-opacity', 0.3);
    } else {
      map.setPaintProperty('transit-lines', 'line-opacity', 0.95);
      map.setPaintProperty('transit-lines-casing', 'line-opacity', 0.82);
      map.setPaintProperty('transit-stations-label', 'text-opacity', 1);
    }
    updateOverlayButton();
  }
  function updateOverlayButton() {
    const btn = $('#btnOverlay'), lab = $('#overlayLabel');
    if (btn) btn.classList.toggle('active', state.transitVisible);
    if (lab) lab.textContent = state.transitVisible ? 'Transit on' : 'Transit';
  }
  function clearFocusBus() {
    state.focusBus = null;
    const map = state.map;
    if (map) {
      const sb = map.getSource('focus-bus'), ss = map.getSource('focus-bus-stops');
      if (sb) sb.setData(fc([])); if (ss) ss.setData(fc([]));
    }
    applyMapState();
  }
  function setFocusBus(data) {
    if (!data) { clearFocusBus(); return; }
    if (state.focusLine != null) { state.focusLine = null; const sf = state.map && state.map.getSource('focus-line'); if (sf) sf.setData(fc([])); }
    state.focusBus = data;
    setMapBounds(true);
    const map = state.map;
    if (map) {
      const sb = map.getSource('focus-bus'), ss = map.getSource('focus-bus-stops');
      if (sb) sb.setData(fc([{ type: 'Feature', properties: { color: data.color }, geometry: { type: 'LineString', coordinates: data.coords } }]));
      if (ss) ss.setData(fc(data.stops.map(p => ({ type: 'Feature', properties: { color: data.color, name: p.name }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }))));
    }
    applyMapState();
  }
  function setFocusLine(idx) {
    state.focusLine = idx;
    if (idx != null) setMapBounds(true);
    state.focusBus = null;
    const map = state.map;
    if (map) {
      const sb = map.getSource('focus-bus'), ss = map.getSource('focus-bus-stops');
      if (sb) sb.setData(fc([])); if (ss) ss.setData(fc([]));
    }
    const src = map && map.getSource('focus-line');
    if (src) {
      if (idx == null) src.setData(fc([]));
      else { const l = state.lines[idx]; src.setData(fc([{ type: 'Feature', properties: { color: l.color }, geometry: { type: 'LineString', coordinates: l.geo.map(p => [p[1], p[0]]) } }])); }
    }
    applyMapState();
  }
  function clearFocusLine() { if ((state.focusLine != null || state.focusBus) && !state.route.shownKey) setMapBounds(false); if (state.focusLine != null) setFocusLine(null); if (state.focusBus) clearFocusBus(); }
  function toggleOverlayFromMap() {
    state.transitVisible = !state.transitVisible;
    if (state.transitVisible) { state.transitFilter = 'all'; clearFocusLine(); }
    applyMapState();
    showToast(state.transitVisible ? 'Transit network shown' : 'Transit network hidden', 1700);
  }
  Object.assign(App, { applyMapState, setFocusLine, setFocusBus, clearFocusLine, toggleOverlayFromMap, updateOverlayButton });

  // ---------- fitting the camera around what is visible ----------
  function visiblePadding() {
    if (isDesktop()) return { top: 36, bottom: 44, left: 36, right: 36 };
    const sheet = $('.sheet.open');
    if (sheet) {
      const top = sheet.offsetTop; // ignores the slide-in transform
      return { top: 26, bottom: Math.max(30, window.innerHeight - top + 16), left: 26, right: 26 };
    }
    return { top: 172, bottom: 238, left: 30, right: 30 };
  }
  function fitCoords(coords, opts) {
    const map = state.map; if (!map || !coords || !coords.length) return;
    const o = opts || {};
    const b = new maplibregl.LngLatBounds();
    coords.forEach(c => b.extend([c[1], c[0]]));
    if (coords.length === 1) { const lat = coords[0][0], lon = coords[0][1]; b.extend([lon - 0.008, lat - 0.006]); b.extend([lon + 0.008, lat + 0.006]); }
    map.fitBounds(b, { padding: visiblePadding(), maxZoom: o.maxZoom || 15.2, duration: o.duration == null ? 700 : o.duration, essential: true });
  }
  function focusMapOnPoint(lat, lon, zoom) { fitCoords([[lat, lon]], { maxZoom: zoom || 15.2, duration: 650 }); }
  // A long route overview needs a wider camera frame than normal browsing.
  function setMapBounds(wide) { if (state.map && state.map.setMaxBounds) state.map.setMaxBounds(wide ? MAX_BOUNDS_WIDE : MAX_BOUNDS_TIGHT); }
  Object.assign(App, { visiblePadding, fitCoords, focusMapOnPoint, setMapBounds });

  // ---------- dark map ----------
  App.isDark = () => document.documentElement.dataset.theme === 'dark';
  function darkColor(c) {
    const el = darkColor.ctx || (darkColor.ctx = document.createElement('canvas').getContext('2d'));
    el.fillStyle = '#000'; el.fillStyle = c; const v = el.fillStyle;
    let r, g, b, a = 1;
    if (v[0] === '#') { r = parseInt(v.slice(1, 3), 16); g = parseInt(v.slice(3, 5), 16); b = parseInt(v.slice(5, 7), 16); }
    else { const m = v.match(/[\d.]+/g).map(Number); r = m[0]; g = m[1]; b = m[2]; a = m[3]; }
    // Keep the hue, turn light surfaces into dark ones and dark labels into light ones.
    const l = (Math.max(r, g, b) + Math.min(r, g, b)) / 510, t = l > 0.55 ? 0.10 + (l - 0.55) * 0.34 : 0.82 - l * 0.35;
    const k = l > 0 ? t / l : 0, avg = 255 * t, mix = x => Math.max(0, Math.min(255, Math.round(l > 0 ? (x * k) * 0.72 + avg * 0.28 : avg)));
    return 'rgba(' + mix(r) + ',' + mix(g) + ',' + Math.min(255, mix(b) + 6) + ',' + a + ')';
  }
  function darkenStyle(style) {
    const walk = v => Array.isArray(v) ? v.map(walk) : (typeof v === 'string' && /^(#|rgb)/.test(v)) ? darkColor(v) : v;
    const fixed = { background: '#0F2430', earth: '#1A232B', water: '#0F2B3A', water_stream: '#0F2B3A', water_river: '#0F2B3A' };
    style.layers.forEach(l => {
      Object.keys(l.paint || {}).forEach(k => {
        if (!/color$/.test(k)) return;
        l.paint[k] = fixed[l.id] && !/halo|text/.test(k) ? fixed[l.id] : /halo/.test(k) ? '#141C23' : /^text/.test(k) ? (/water/.test(l.id) ? '#6FA9C4' : /^places_(locality|region|country)/.test(l.id) ? '#D5DEE5' : '#9DAAB4') : walk(l.paint[k]);
      });
    });
  }

  // ---------- long press drops a pin ----------
  function bindLongPress(map) {
    let timer = null, start = null;
    const cancel = () => { clearTimeout(timer); timer = null; };
    const drop = ll => { cancel(); if (!state.nav.active && !state.sheet) { openPinSheet(ll.lat, ll.lng); try { if (navigator.vibrate) navigator.vibrate(15); } catch (e) { /* ignore */ } } };
    map.on('touchstart', e => {
      cancel(); if (e.originalEvent.touches.length !== 1 || state.nav.active || state.sheet) return;
      start = e.point; const ll = e.lngLat; timer = setTimeout(() => drop(ll), 550);
    });
    map.on('touchmove', e => { if (timer && start && Math.hypot(e.point.x - start.x, e.point.y - start.y) > 9) cancel(); });
    ['touchend', 'touchcancel', 'movestart'].forEach(ev => map.on(ev, cancel));
    map.on('contextmenu', e => { e.preventDefault(); drop(e.lngLat); });
    // Lifting the finger must not count as a tap outside the sheet that just opened.
    window.addEventListener('touchend', () => { if (state.pinMarker) state.pinReleasedAt = Date.now(); }, true);
  }
  function clearPin() { if (state.pinMarker) { state.pinMarker.remove(); state.pinMarker = null; } }

  // ---------- map click on stations / piers / bus stops ----------
  function onMapClick(e) {
    if (state.nav.active || state.sheet) return;
    const map = state.map, S = state;
    if (!S.transitVisible) return;
    const pad = 10, box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
    const layers = [];
    if (S.transitVisible && S.transitFilter !== 'ferry') layers.push('transit-stations');
    if (S.transitVisible && (S.transitFilter === 'all' || S.transitFilter === 'ferry')) layers.push('piers');
    if (S.transitVisible && S.busStops) layers.push('bus-stops');
    if (!layers.length) return;
    const feats = map.queryRenderedFeatures(box, { layers });
    if (!feats.length) return;
    const st = feats.find(f => f.layer.id === 'transit-stations');
    if (st) { const p = st.properties; const g = findStationGroup(p.lat, p.lon, p.name, 300); if (g) { openStationSheet(g); return; } }
    const pier = feats.find(f => f.layer.id === 'piers');
    if (pier) { const p = S.piers[+pier.properties.idx]; if (p) { openPierSheet(p); return; } }
    const bus = feats.find(f => f.layer.id === 'bus-stops');
    if (bus) { const s = S.bus.stops[+bus.properties.idx]; if (s) openBusStopSheet(s); }
  }

  // ---------- data-derived lookups ----------
  function buildStationGroups() {
    const groups = [];
    state.lines.forEach((line, li) => line.stations.forEach((st, si) => {
      let g = groups.find(g => (g.name === st.name && R.hav(g.lat, g.lon, st.lat, st.lon) < 650) || R.hav(g.lat, g.lon, st.lat, st.lon) < 170);
      if (!g) { g = { key: 'st' + groups.length, name: st.name, lat: st.lat, lon: st.lon, hub: !!st.hub, open: st.open !== false, occurrences: [] }; groups.push(g); }
      g.occurrences.push({ line: li, idx: si });
      g.hub = g.hub || !!st.hub; g.open = g.open || st.open !== false;
      if (g.occurrences.length === 1) g.name = st.name;
    }));
    groups.forEach(g => { g.lineIdx = Array.from(new Set(g.occurrences.map(o => o.line))); });
    return groups;
  }
  function findStationGroup(lat, lon, name, maxM) {
    const lim = maxM || 280;
    let best = null, bestD = Infinity;
    for (const g of state.stationGroups) {
      const d = R.hav(lat, lon, g.lat, g.lon);
      if (d > lim) continue;
      let score = d;
      if (name && (g.name === name || g.occurrences.some(o => state.lines[o.line].stations[o.idx].name === name))) score -= lim;
      if (score < bestD) { bestD = score; best = g; }
    }
    return best;
  }
  Object.assign(App, { buildStationGroups, findStationGroup });

  function buildSearchIndex() {
    const items = [];
    const curatedNorm = state.curated.map(c => ({ n: norm(c.name), tr: norm(c.tr), lat: c.lat, lon: c.lon }));
    state.curated.forEach(p => items.push({ type: 'place', name: p.name, sub: [p.label, p.tr].filter(Boolean).join(' · '), group: p.group, lat: p.lat, lon: p.lon, data: p, _n: norm([p.name, p.tr, p.aliases].join(' ')), _k: norm([p.tr, p.aliases, p.label, 'istanbul'].join(' ')), _t: 'place', _score: 30 }));
    state.osmPlaces.forEach(p => {
      if (state.curated.some(c => R.hav(c.lat, c.lon, p.lat, p.lon) < 95)) return;
      const meta = GROUP_META[p.group] || { label: 'Place' };
      const sub = KIND_LABEL[p.kind] || meta.label;
      items.push({ type: 'place', name: p.name, sub, group: p.group, lat: p.lat, lon: p.lon, data: p, _n: norm(p.name), _k: norm(sub + (p.group === 'hotel' ? ' hotel otel stay' : '')), _t: 'place', _score: (p.desc ? 2 : 0) + (p.wiki ? 2 : 0) + (p.heritage ? 2 : 0) + (p.kind === 'place_of_worship' ? 1 : 0) });
    });
    state.stationGroups.forEach(g => items.push({ type: 'station', name: g.name, sub: g.lineIdx.map(i => state.lines[i].code).join(' · ') + ' station', group: 'transit', lat: g.lat, lon: g.lon, data: g, _n: norm(g.name), _k: norm('station metro tram marmaray metrobus ' + g.lineIdx.map(i => state.lines[i].code + ' ' + state.lines[i].typeLabel).join(' ')), _t: 'station', _score: 18 }));
    state.piers.forEach(p => items.push({ type: 'pier', name: p.name, sub: 'Ferry pier', group: 'transit', lat: p.lat, lon: p.lon, data: p, _n: norm(p.name), _k: norm('ferry pier iskele terminal vapur'), _t: 'pier', _score: 10 }));
    state.bus.stops.forEach(s => items.push({ type: 'bus', name: s[0], sub: 'İETT bus stop', group: 'bus', lat: s[1], lon: s[2], data: s, _n: norm(s[0]), _k: '', _t: 'bus', _score: 0 }));
    state.lines.forEach((l, i) => items.push({ type: 'line', name: l.code + ' · ' + l.name, sub: l.typeLabel + ' line · ' + l.stations.length + ' stations', group: 'transit', lat: 0, lon: 0, data: l, lineIndex: i, _n: norm(l.code + ' ' + l.name), _k: norm(l.code + ' ' + l.typeLabel + ' ' + l.name + ' line'), _t: 'line', _score: 20 }));
    if (state.ferryNet) state.ferryNet.lines.forEach((l, i) => {
      const p = state.ferryNet.patterns.find(x => x[0] === i), s0 = state.ferryNet.stops[p[2][0]];
      items.push({ type: 'ferryline', name: l.name, sub: 'Ferry · ' + l.operator, group: 'transit', lat: s0[1], lon: s0[2], data: { ferryIdx: i }, _n: norm(l.name), _k: norm('ferry vapur iskele ' + l.operator), _t: 'ferryline', _score: 22 });
    });
    if (state.busNet && state.busNet.routes) {
      const bn = state.busNet, byRoute = new Map();
      bn.patterns.forEach(p => { let g = byRoute.get(p[0]); if (!g) { g = { heads: new Set(), trips: 0, first: p }; byRoute.set(p[0], g); } g.heads.add(p[1]); g.trips += (p[5] ? p[5].length : 0); });
      bn.routes.forEach((r, ri) => {
        const g = byRoute.get(ri); if (!g) return;
        const s0 = bn.stops[g.first[3][0]] || [r[1], 41.01, 28.97];
        items.push({ type: 'busline', name: r[0] + ' · ' + (r[1] || 'Bus route'), sub: 'Bus route · ' + g.heads.size + ' direction' + (g.heads.size === 1 ? '' : 's'), group: 'bus', lat: s0[1], lon: s0[2], data: { code: r[0], routeIdx: ri }, _n: norm(r[0] + ' ' + (r[1] || '')), _k: norm('bus iett otobus ' + r[0] + ' ' + (r[1] || '') + ' ' + Array.from(g.heads).join(' ')), _t: 'busline', _score: 24 });
      });
    }
    state.searchIndex = items;
  }
  function searchPlaces(q, opts) {
    const nq = norm(q); if (!nq) return [];
    const words = nq.split(' '), types = opts && opts.types;
    const out = [], seenBus = new Set();
    for (let k = 0; k < state.searchIndex.length; k++) {
      const it = state.searchIndex[k];
      if (types && types.indexOf(it.type) < 0) continue;
      const n = it._n; let s = 0;
      if (it.type === 'bus') { if (seenBus.has(n)) continue; seenBus.add(n); }
      if (n === nq) s += 1000; else if (n.startsWith(nq)) s += 700; else if (n.split(' ').some(w => w.startsWith(nq))) s += 560; else if (n.indexOf(nq) >= 0) s += 390;
      if (it._k && it._k.indexOf(nq) >= 0) s += (it.type === 'busline' || it.type === 'line') ? 90 : 250;
      if (words.length > 1) {
        let all = true; for (const w of words) { if (n.indexOf(w) < 0 && !(it._k && it._k.indexOf(w) >= 0)) { all = false; break; } }
        if (all) s += 120; else if (s < 560) s = 0;
      }
      if (!s) continue;
      if ((it.type === 'busline' || it.type === 'line') && it.data && it.data.code) {
        const code = norm(it.data.code);
        if (code === nq) s += 600; else if (code.indexOf(nq) === 0) s += 120;
      }
      s += (it._score || 0) + (it.type === 'station' ? 18 : it.type === 'pier' ? 10 : it.type === 'line' ? 8 : it.type === 'busline' ? 10 : it.type === 'bus' ? -28 : (it.type === 'place' && it.group === 'transit' ? 140 : 0));
      out.push({ it, s });
    }
    out.sort((a, b) => b.s - a.s || a.it._n.length - b.it._n.length);
    return out.slice(0, 40).map(x => x.it);
  }
  Object.assign(App, { buildSearchIndex, searchPlaces });

  // ---------- explore: category chips, carousel and markers ----------
  function exploreItemsFor(cat) {
    if (cat === 'all') return state.curated.slice();
    const primary = state.curated.filter(p => p.group === cat);
    const extras = state.osmPlaces.filter(p => p.group === cat && !state.curated.some(c => R.hav(c.lat, c.lon, p.lat, p.lon) < 100))
      .sort((a, b) => ((b.wiki ? 2 : 0) + (b.desc ? 2 : 0) + (b.heritage ? 2 : 0) + (b.kind === 'place_of_worship' ? 1 : 0)) - ((a.wiki ? 2 : 0) + (a.desc ? 2 : 0) + (a.heritage ? 2 : 0) + (a.kind === 'place_of_worship' ? 1 : 0)) || a.name.length - b.name.length);
    return primary.concat(extras.slice(0, Math.max(0, 46 - primary.length)));
  }
  function renderCategoryChips() {
    $('#categoryChips').innerHTML = EXPLORE_CATS.map(c => '<button class="chip ' + (state.category === c.id ? 'active' : '') + '" data-cat="' + c.id + '" role="tab" aria-selected="' + (state.category === c.id) + '">' + icon(c.icon) + esc(c.label) + '</button>').join('');
  }
  function setCategory(cat) {
    if (state.category === cat) return;
    state.category = cat;
    renderCategoryChips();
    state.exploreItems = exploreItemsFor(cat);
    state.carouselItems = state.exploreItems.slice();
    renderCarousel();
    renderPlaceMarkers();
    if (cat === 'all') { state.map.easeTo({ center: [28.9755, 41.0125], zoom: isDesktop() ? 11.5 : 11.2, duration: 650, essential: true }); }
    else { setTimeout(() => fitCoords(state.exploreItems.slice(0, 28).map(p => [p.lat, p.lon]), { maxZoom: 12.8, duration: 650 }), 30); }
  }
  function renderCarousel() {
    const items = state.carouselItems = state.exploreItems.slice();
    const cat = EXPLORE_CATS.find(c => c.id === state.category) || EXPLORE_CATS[0];
    $('#carouselTitle').textContent = state.category === 'all' ? 'Popular in Istanbul' : cat.label + ' in Istanbul';
    $('#carouselCount').textContent = items.length + (items.length === 1 ? ' place' : ' places');
    $('#carouselTrack').innerHTML = items.map((p, i) => {
      const meta = GROUP_META[p.group] || { icon: 'pin', label: 'Place' };
      const sub = p.tr || p.label || KIND_LABEL[p.kind] || meta.label;
      return '<button class="place-card" data-idx="' + i + '"><span class="place-icon g-' + esc(p.group || 'sight') + '">' + icon(meta.icon) + '</span><span class="place-card-text"><strong>' + esc(p.name) + '</strong><small>' + esc(sub) + '</small></span>' + icon('chevron-right', 'chev') + '</button>';
    }).join('');
  }
  function renderPlaceMarkers() {
    state.markers.forEach(m => m.marker.remove());
    state.markers = []; state.markerByKey = new Map();
    if (!state.map) return;
    state.exploreItems.forEach(p => {
      const meta = GROUP_META[p.group] || { icon: 'pin', label: 'Place' };
      const el = document.createElement('button');
      el.type = 'button'; el.className = 'place-pin g-' + (p.group || 'sight'); el.setAttribute('aria-label', p.name); el.title = p.name;
      el.innerHTML = '<span class="pin-body">' + icon(meta.icon) + '</span>';
      const key = placeKey(p);
      el.addEventListener('click', ev => { ev.stopPropagation(); openPlaceSheet(p); });
      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lon, p.lat]).addTo(state.map);
      const rec = { marker, el, place: p, key };
      state.markers.push(rec); if (!state.markerByKey.has(key)) state.markerByKey.set(key, rec);
    });
  }
  function setActiveMarker(key) { state.markers.forEach(m => m.el.classList.toggle('active', !!key && m.key === key)); }

  // ---------- sheets + dock ----------
  function updateDock(tab) {
    $$('#dock .dock-btn').forEach(b => { const on = b.dataset.tab === tab; b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  }
  function cleanupSheet(prev, next) {
    if (!prev || prev === next) return;
    if (prev === 'routes' && !state.nav.active && App.clearRouteOnMap) {
      const hadRoute = !!(state.route && state.route.shownKey);
      App.clearRouteOnMap();
      if (hadRoute && state.map) state.map.easeTo({ center: [28.9755, 41.0125], zoom: isDesktop() ? 11.5 : 11.2, duration: 550, essential: true });
    }
    if (prev === 'place') { clearPin(); setActiveMarker(null); state.currentPlace = null; }
    if (prev === 'transit') { clearFocusLine(); state.transitView = 'list'; state.transitLine = null; state.selectedStationKey = null; }
  }
  function openSheet(name) {
    if (state.nav.active) return;
    const prev = state.sheet, el = document.getElementById('sheet-' + name); if (!el) return;
    cleanupSheet(prev, name);
    $$('.sheet.open').forEach(s => { if (s !== el) s.classList.remove('open'); });
    el.classList.add('open'); state.sheet = name; state.tab = name === 'routes' ? 'routes' : name === 'transit' ? 'transit' : 'map';
    $('#ui').classList.add('sheet-open'); $('#scrim').classList.add('show');
    updateDock(state.tab);
  }
  function closeSheets() {
    const prev = state.sheet; if (!prev) return;
    cleanupSheet(prev, null);
    $$('.sheet.open').forEach(s => s.classList.remove('open'));
    $('#ui').classList.remove('sheet-open'); $('#scrim').classList.remove('show');
    state.sheet = null; state.tab = 'map'; updateDock('map');
  }
  Object.assign(App, { openSheet, closeSheets, updateDock });

  // ---------- place, station, pier and bus-stop sheets ----------
  function sheetHead(eyebrow) {
    return '<div class="sheet-head"><div><div class="eyebrow">' + esc(eyebrow) + '</div></div><button class="icon-btn" data-close="place" aria-label="Close details">' + icon('close') + '</button></div>';
  }
  function sheetActions() {
    return '<div class="sheet-actions"><button class="btn primary" data-action="directions">' + icon('route') + 'Go here</button><button class="btn ghost" data-action="start">' + icon('navigation') + 'Start here</button><button class="btn ghost icon-only" data-action="focus" aria-label="Show on map" title="Show on map">' + icon('pin') + '</button></div>';
  }
  // Clock text for seconds after midnight.
  function clockText(sec) {
    const m = Math.floor(sec / 60);
    return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  }
  function departuresHtml(rows, limit) {
    if (!rows.length) return '<div class="footer-note">No departures in the timetable for the next day.</div>';
    const now = R.istanbulClock().sec;
    return '<div class="dep-list">' + rows.slice(0, limit || 12).map(r => {
      const mins = Math.max(0, Math.round((r.times[0] - now) / 60)), first = r.times[0] >= 86400 && mins > 180 ? 'Tomorrow' : mins < 1 ? 'Now' : mins < 60 ? mins + ' min' : clockText(r.times[0]);
      const attr = r.type === 'ferry' ? 'data-open-ferry="' + r.lineIdx + '"' : 'data-bus-code="' + esc(r.code) + '"';
      return '<button class="dep-row" ' + attr + '>' + lineBadge(r.code, r.color, 'bus') + '<span class="dep-main"><strong>' + esc(r.headsign) + '</strong><small>' + (r.operator ? esc(r.operator) + ' · ' : '') + r.times.map(clockText).join(' · ') + '</small></span><span class="dep-in">' + first + '</span></button>';
    }).join('') + '</div>';
  }
  function nearbyHtml(lat, lon) {
    const near = (list, max, n) => list.map(x => ({ x, d: R.hav(lat, lon, x.lat, x.lon) })).filter(o => o.d <= max).sort((a, b) => a.d - b.d).slice(0, n);
    const rows = [], perName = {}; let busRows = 0;
    near(state.stationGroups.map((g, i) => ({ lat: g.lat, lon: g.lon, i, g })), 2000, 4).forEach(o => rows.push({ d: o.d, attr: 'data-near-station="' + o.x.i + '"', ic: 'transit', grp: 'g-transit', name: o.x.g.name, sub: o.x.g.lineIdx.map(i => state.lines[i].code).join(' · ') }));
    near(state.piers.map((p, i) => ({ lat: p.lat, lon: p.lon, i, p })), 2000, 3).forEach(o => rows.push({ d: o.d, attr: 'data-near-pier="' + o.x.i + '"', ic: 'ferry', grp: 'g-transit', name: o.x.p.name, sub: 'Ferry pier' }));
    near(state.bus.stops.map((s, i) => ({ lat: s[1], lon: s[2], i, s })), 700, 60).forEach(o => {
      const n = perName[o.x.s[0]] || 0; if (n >= 2 || busRows >= 6) return; perName[o.x.s[0]] = n + 1; busRows++; // big terminals have many platforms
      const routes = String(o.x.s[3] || '').split(',').filter(Boolean);
      rows.push({ d: o.d, attr: 'data-near-bus="' + o.x.i + '"', ic: 'bus', grp: 'g-bus', name: o.x.s[0], sub: routes.slice(0, 6).join(', ') + (routes.length > 6 ? ' +' + (routes.length - 6) : '') });
    });
    if (!rows.length) return '<div class="footer-note">No stop within walking distance.</div>';
    rows.sort((a, b) => a.d - b.d);
    return '<div class="list-label">Nearby stops <span>straight-line distance</span></div>' + rows.map(r => '<button class="line-card pier-card" ' + r.attr + '><span class="place-icon ' + r.grp + '">' + icon(r.ic) + '</span><span class="line-info"><strong>' + esc(r.name) + '</strong><small>' + esc(r.sub || 'Bus stop') + '</small></span><span class="near-dist">' + fmtDist(r.d) + '</span></button>').join('');
  }
  function openPinSheet(lat, lon, mine) {
    if (state.nav.active) return;
    const b = MAX_BOUNDS_TIGHT; if (lon < b[0][0] || lon > b[1][0] || lat < b[0][1] || lat > b[1][1]) return;
    const name = mine ? 'My location' : 'Dropped pin';
    clearPin();
    openSheet('place');
    if (!mine) {
      const el = document.createElement('div'); el.className = 'route-marker end'; el.innerHTML = icon('pin');
      state.pinMarker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([lon, lat]).addTo(state.map);
    }
    state.currentPlace = { name, lat, lon, type: mine ? 'current' : 'pin', group: 'transit', data: null };
    $('#placeContent').innerHTML = sheetHead(mine ? 'AROUND YOU' : 'POINT ON THE MAP') +
      '<div class="place-hero g-transit"><div class="place-hero-icon">' + icon(mine ? 'locate' : 'pin') + '</div><div><h2>' + name + '</h2><div class="place-tr">' + lat.toFixed(5) + ', ' + lon.toFixed(5) + '</div></div></div>' +
      sheetActions() + nearbyHtml(lat, lon);
    $('#sheet-place').scrollTop = 0;
    setTimeout(() => focusMapOnPoint(lat, lon, 15.2), 60);
  }
  async function onNearbyClick() { try { const p = await locateMe(false); openPinSheet(p.lat, p.lon, true); } catch (e) { /* toast shown by locateMe */ } }
  function openPlaceSheet(place, opts) {
    if (state.nav.active) return;
    if ($('#picker').classList.contains('open')) closePicker();
    const o = opts || {};
    const meta = GROUP_META[place.group] || { icon: 'pin', label: 'Place' };
    const label = place.label || KIND_LABEL[place.kind] || meta.label;
    const tr = place.tr && place.tr !== place.name ? place.tr : '';
    const desc = place.desc || ('A ' + (KIND_LABEL[place.kind] || meta.label).toLowerCase() + ' in Istanbul. This listing comes from OpenStreetMap and is available offline.');
    let chips = '<span class="meta-chip teal">' + icon('check') + 'Saved offline</span><span class="meta-chip">' + esc(label) + '</span>';
    if (place.hours) chips += '<span class="meta-chip">' + icon('clock') + esc(place.hours) + '</span>';
    state.currentPlace = { name: place.name, lat: place.lat, lon: place.lon, type: 'place', group: place.group || 'sight', data: place };
    setActiveMarker(placeKey(place));
    $('#placeContent').innerHTML = sheetHead(o.eyebrow || 'PLACE') +
      '<div class="place-hero g-' + esc(place.group || 'sight') + '"><div class="place-hero-icon">' + icon(meta.icon) + '</div><div><div class="eyebrow">' + esc(label) + '</div><h2>' + esc(place.name) + '</h2>' + (tr ? '<div class="place-tr">' + esc(tr) + '</div>' : '') + '</div></div>' +
      '<p class="place-desc">' + esc(desc) + '</p><div class="place-meta">' + chips + '</div>' +
      sheetActions() +
      '<div class="coord-line">' + Number(place.lat).toFixed(4) + '° N, ' + Number(place.lon).toFixed(4) + '° E' + (place.wiki ? ' · Wikipedia: ' + esc(place.wiki) : '') + '</div>';
    openSheet('place');
    setTimeout(() => focusMapOnPoint(place.lat, place.lon, o.zoom || 15), 60);
  }
  function openStationSheet(group) {
    if (state.nav.active) return;
    if ($('#picker').classList.contains('open')) closePicker();
    state.currentPlace = { name: group.name, lat: group.lat, lon: group.lon, type: 'station', group: 'transit', data: group };
    state.transitVisible = true; state.transitFilter = 'all'; applyMapState();
    const rows = group.lineIdx.map(li => {
      const l = state.lines[li];
      return '<button class="line-card" data-open-line="' + li + '">' + lineBadge(l.code, l.color) + '<span class="line-info"><strong>' + esc(l.name) + '</strong><small>' + esc(l.typeLabel) + ' line · ' + l.stations.length + ' stations</small></span>' + icon('chevron-right', 'chev') + '</button>';
    }).join('');
    $('#placeContent').innerHTML = sheetHead('TRANSIT STATION') +
      '<div class="place-hero g-transit"><div class="place-hero-icon">' + icon('transit') + '</div><div><div class="eyebrow">' + group.lineIdx.length + (group.lineIdx.length === 1 ? ' LINE' : ' LINES') + '</div><h2>' + esc(group.name) + '</h2><div class="place-tr">' + (group.hub ? 'Interchange station' : 'Istanbul public transport') + '</div></div></div>' +
      '<p class="place-desc">Lines that stop here. Tap a line to see all its stations, or get walking directions to the station.</p><div class="line-list">' + rows + '</div>' +
      sheetActions();
    openSheet('place');
    setTimeout(() => focusMapOnPoint(group.lat, group.lon, 15.3), 60);
  }
  function openPierSheet(pier) {
    if (state.nav.active) return;
    if ($('#picker').classList.contains('open')) closePicker();
    state.currentPlace = { name: pier.name, lat: pier.lat, lon: pier.lon, type: 'pier', group: 'transit', data: pier };
    state.transitVisible = true; if (state.transitFilter !== 'all' && state.transitFilter !== 'ferry') state.transitFilter = 'all'; applyMapState();
    $('#placeContent').innerHTML = sheetHead('FERRY PIER') +
      '<div class="place-hero g-transit"><div class="place-hero-icon">' + icon('transit') + '</div><div><div class="eyebrow">FERRY PIER</div><h2>' + esc(pier.name) + '</h2><div class="place-tr">Bosphorus &amp; Marmara ferries</div></div></div>' +
      sheetActions() + '<div class="list-label">Next ferries <span>timetable</span></div>' +
      departuresHtml(R.departuresNear(state.lines, state.busNet, pier.lat, pier.lon, 350, ['ferry'], null, 4)) +
      '<div class="footer-note">Includes piers within a short walk. Ferry times come from the İBB timetable that ran to the end of 2024. Bad weather and season changes affect ferries, so check the board at the pier.</div>';
    openSheet('place');
    setTimeout(() => focusMapOnPoint(pier.lat, pier.lon, 15.2), 60);
  }
  function openBusStopSheet(stop) {
    if (state.nav.active) return;
    if ($('#picker').classList.contains('open')) closePicker();
    const routes = String(stop[3] || '').split(',').filter(Boolean);
    state.currentPlace = { name: stop[0], lat: stop[1], lon: stop[2], type: 'bus', group: 'bus', data: stop };
    state.transitVisible = true; state.busStops = true; state.transitFilter = 'all'; applyMapState();
    const chips = routes.length ? routes.map(r => '<button class="meta-chip bus-chip" data-bus-code="' + esc(r) + '">' + icon('bus') + esc(r) + '</button>').join('') : '<span class="meta-chip">Bus stop</span>';
    $('#placeContent').innerHTML = sheetHead('BUS STOP') +
      '<div class="place-hero g-bus"><div class="place-hero-icon">' + icon('bus') + '</div><div><div class="eyebrow">İETT BUS STOP</div><h2>' + esc(stop[0]) + '</h2><div class="place-tr">' + (routes.length ? 'Served by ' + routes.length + ' bus route' + (routes.length === 1 ? '' : 's') : 'Istanbul bus network') + '</div></div></div>' +
      sheetActions() + '<div class="list-label">Next departures <span>timetable</span></div>' +
      departuresHtml(R.departuresNear(state.lines, state.busNet, stop[1], stop[2], 22, ['bus', 'metrobus'], null, 4), 20) +
      '<div class="list-label">Routes at this stop</div><div class="place-meta">' + chips + '</div>';
    openSheet('place');
    setTimeout(() => focusMapOnPoint(stop[1], stop[2], 15.8), 60);
  }
  function onPlaceContentClick(e) {
    if (e.target.closest('[data-close]')) { closeSheets(); return; }
    const openLine = e.target.closest('[data-open-line]');
    if (openLine) { if (App.openTransitSheet) App.openTransitSheet({ line: +openLine.dataset.openLine }); return; }
    const busCode = e.target.closest('[data-bus-code]');
    if (busCode) { if (App.openBusRouteSheet) App.openBusRouteSheet(busCode.dataset.busCode); return; }
    const ferryBtn = e.target.closest('[data-open-ferry]');
    if (ferryBtn) { if (App.openFerryLine) App.openFerryLine(+ferryBtn.dataset.openFerry); return; }
    const ns = e.target.closest('[data-near-station]'); if (ns) { clearPin(); openStationSheet(state.stationGroups[+ns.dataset.nearStation]); return; }
    const np = e.target.closest('[data-near-pier]'); if (np) { clearPin(); openPierSheet(state.piers[+np.dataset.nearPier]); return; }
    const nb = e.target.closest('[data-near-bus]'); if (nb) { clearPin(); openBusStopSheet(state.bus.stops[+nb.dataset.nearBus]); return; }
    const act = e.target.closest('[data-action]'); if (!act || !state.currentPlace) return;
    const item = state.currentPlace;
    if (act.dataset.action === 'directions') {
      if (App.directionsTo) App.directionsTo(item);
    } else if (act.dataset.action === 'start') {
      if (App.directionsFrom) App.directionsFrom(item);
    } else if (act.dataset.action === 'focus') {
      const type = item.type, data = item.data || {};
      closeSheets();
      if (type === 'place' && data && data.id) setActiveMarker(placeKey(data));
      state.map.easeTo({ center: [item.lon, item.lat], zoom: Math.max(state.map.getZoom(), 15), duration: 700, essential: true });
    }
  }

  // ---------- search + location picker ----------
  function curatedToPick(p) { return { type: 'place', name: p.name, sub: [p.label, p.tr].filter(Boolean).join(' · '), group: p.group, lat: p.lat, lon: p.lon, data: p }; }
  function pickRow(it, idx) {
    let icHtml;
    if (it.type === 'line') icHtml = '<span class="pick-icon line-ic">' + lineBadge(it.data.code, it.data.color) + '</span>';
    else {
      const name = it.type === 'pier' || it.type === 'ferryline' ? 'ferry' : it.type === 'station' ? 'transit' : (it.type === 'bus' || it.type === 'busline') ? 'bus' : (GROUP_META[it.group] || { icon: 'pin' }).icon;
      const grp = (it.type === 'bus' || it.type === 'busline') ? 'g-bus' : 'g-' + (it.group || 'transit');
      icHtml = '<span class="pick-icon ' + grp + '">' + icon(name) + '</span>';
    }
    return '<button class="pick-row" data-idx="' + idx + '">' + icHtml + '<span class="pick-main"><strong>' + esc(it.name) + '</strong><small>' + esc(it.sub || '') + '</small></span>' + ((it.type === 'line' || it.type === 'busline' || it.type === 'ferryline') ? icon('chevron-right', 'chev') : '') + '</button>';
  }
  function openPicker(mode) {
    if (state.nav.active) return;
    state.picker.mode = mode; state.picker.results = [];
    const input = $('#pickerInput'); input.value = '';
    input.placeholder = mode === 'from' ? 'Search starting point' : mode === 'to' ? 'Search destination' : 'Search places, stops & lines';
    $('#pickerTitle').textContent = mode === 'from' ? 'CHOOSE STARTING POINT' : mode === 'to' ? 'CHOOSE DESTINATION' : 'SEARCH';
    $('#picker').classList.add('open'); $('#picker').setAttribute('aria-hidden', 'false');
    renderPickerBody('');
    setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 190);
  }
  function closePicker() {
    const p = $('#picker'); if (!p) return;
    p.classList.remove('open'); p.setAttribute('aria-hidden', 'true');
    clearTimeout(state.picker.debounce); $('#pickerInput').blur(); state.picker.results = [];
  }
  function renderPickerBody(q) {
    const body = $('#pickerBody'), mode = state.picker.mode, query = String(q || '').trim(), search = mode === 'search';
    if (!query) {
      const pop = state.curated.slice(0, search ? 8 : 7).map(curatedToPick);
      state.picker.results = pop;
      let html = '';
      if (!search) html += '<button class="pick-locate" data-pick="locate"><span class="pick-icon g-transit">' + icon('locate') + '</span><span class="pick-main"><strong>Use my current location</strong><small>Works with GPS, fully offline</small></span>' + icon('chevron-right', 'chev') + '</button>';
      html += '<div class="picker-section">Popular places <span>' + state.curated.length + ' handpicked</span></div>' + pop.map((it, i) => pickRow(it, i)).join('');
      if (search) {
        html += '<div class="picker-section">Try a search</div><div class="quick-chips">' + ['Hagia Sophia', 'Taksim', 'Kadıköy', 'Galata Tower', 'Metro', 'Ferry'].map(x => '<button class="quick-chip" data-quick="' + esc(x) + '">' + esc(x) + '</button>').join('') + '</div>';
        html += '<div class="picker-section">Transit lines <span>' + state.lines.length + ' lines</span></div>';
        html += state.lines.slice(0, 5).map((l, i) => '<button class="pick-row" data-line-idx="' + i + '"><span class="pick-icon line-ic">' + lineBadge(l.code, l.color) + '</span><span class="pick-main"><strong>' + esc(l.code) + ' · ' + esc(l.name) + '</strong><small>' + esc(l.typeLabel) + ' · ' + l.stations.length + ' stations</small></span>' + icon('chevron-right', 'chev') + '</button>').join('');
        html += '<div class="pick-footer">Map data © OpenStreetMap contributors · İBB Open Data · MetroFlow. <button data-about>About &amp; data</button></div>';
      }
      body.innerHTML = html; return;
    }
    const results = searchPlaces(query, search ? null : { types: ['place', 'station', 'pier', 'bus'] });
    state.picker.results = results;
    if (!results.length) { body.innerHTML = '<div class="pick-empty">' + icon('search') + '<div>No places found for “' + esc(query) + '”.<br>Try a station, landmark, district, ferry pier or bus number such as 15B.</div></div>'; return; }
    body.innerHTML = '<div class="picker-section">Results <span>' + results.length + ' found</span></div>' + results.map((it, i) => pickRow(it, i)).join('');
  }
  function onPickerInput() { clearTimeout(state.picker.debounce); const v = $('#pickerInput').value; state.picker.debounce = setTimeout(() => { renderPickerBody(v); $('#pickerBody').scrollTop = 0; }, 70); }
  function pickResult(item) {
    const mode = state.picker.mode;
    if (mode === 'from' || mode === 'to') {
      closePicker();
      state.route[mode] = { name: item.name, lat: item.lat, lon: item.lon, type: item.type, group: item.group || '' };
      if (App.updateRouteForm) App.updateRouteForm();
      if (state.sheet === 'routes' && App.calculateRoute) App.calculateRoute();
      return;
    }
    closePicker();
    if (item.type === 'line') { if (App.openTransitSheet) App.openTransitSheet({ line: item.lineIndex != null ? item.lineIndex : state.lines.findIndex(l => l.code === item.data.code) }); }
    else if (item.type === 'busline') { if (App.openBusRouteSheet) App.openBusRouteSheet(item.data.code); }
    else if (item.type === 'ferryline') { if (App.openFerryLine) App.openFerryLine(item.data.ferryIdx); }
    else if (item.type === 'station') openStationSheet(item.data);
    else if (item.type === 'pier') openPierSheet(item.data);
    else if (item.type === 'bus') openBusStopSheet(item.data);
    else openPlaceSheet(item.data);
  }
  function onPickerBodyClick(e) {
    const about = e.target.closest('[data-about]'); if (about) { openCredits(); return; }
    const quick = e.target.closest('[data-quick]'); if (quick) { const inp = $('#pickerInput'); inp.value = quick.dataset.quick; renderPickerBody(inp.value); bodyScrollTop(); return; }
    const locateBtn = e.target.closest('[data-pick="locate"]'); if (locateBtn) { useCurrentLocationForPicker(); return; }
    const lineBtn = e.target.closest('[data-line-idx]'); if (lineBtn) { closePicker(); if (App.openTransitSheet) App.openTransitSheet({ line: +lineBtn.dataset.lineIdx }); return; }
    const row = e.target.closest('[data-idx]'); if (row) { const it = state.picker.results[+row.dataset.idx]; if (it) pickResult(it); }
  }
  function bodyScrollTop() { const b = $('#pickerBody'); if (b) b.scrollTop = 0; }
  function getCurrentPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('This device does not support location.')); return; }
      navigator.geolocation.getCurrentPosition(resolve, err => {
        reject(new Error(err && err.code === 1 ? 'Location permission is needed. Allow location for this app in settings.' : err && err.code === 3 ? 'Location is taking too long. Try again.' : 'Location is not available right now.'));
      }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
    });
  }
  function acceptUserLocation(lat, lon) {
    state.userLocation = { lat, lon };
    if (!state.userMarker) {
      const el = document.createElement('div'); el.className = 'user-marker'; el.innerHTML = '<div class="user-dot"></div>';
      state.userMarker = new maplibregl.Marker({ element: el, anchor: 'center' });
    }
    state.userMarker.setLngLat([lon, lat]).addTo(state.map);
  }
  async function locateMe(silent) {
    try {
      const pos = await getCurrentPosition();
      const lat = +pos.coords.latitude, lon = +pos.coords.longitude;
      if (!(lat > 40.3 && lat < 41.7 && lon > 27.4 && lon < 30.3)) throw new Error('Your location is outside Istanbul, so it cannot be shown on this map.');
      acceptUserLocation(lat, lon);
      return { lat, lon };
    } catch (err) { if (!silent) showToast(err.message || 'Location is not available.'); throw err; }
  }
  async function onLocateClick() {
    try { const p = await locateMe(false); state.map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(state.map.getZoom(), 14.6), duration: 850, essential: true }); showToast('You are here', 1500); } catch (e) { /* toast shown by locateMe */ }
  }
  async function useCurrentLocationForPicker() {
    const field = state.picker.mode === 'to' ? 'to' : 'from';
    try {
      const p = await locateMe(true);
      closePicker();
      state.route[field] = { name: 'My location', lat: p.lat, lon: p.lon, type: 'current', group: 'transit' };
      if (App.updateRouteForm) App.updateRouteForm();
      if (state.sheet === 'routes' && App.calculateRoute) App.calculateRoute();
      showToast(field === 'from' ? 'Start set to your current location' : 'Destination set to your current location', 2000);
    } catch (err) { showToast(err.message || 'Location is not available. Check location permission.', 3200); }
  }
  Object.assign(App, { FERRY_COLOR, clockText, departuresHtml, openPinSheet, openPicker, closePicker, locateMe, acceptUserLocation, openPlaceSheet, openStationSheet, openPierSheet, openBusStopSheet, renderPlaceMarkers });

  // ---------- credits, dock, back button ----------
  function openCredits() { state.creditsOpen = true; $('#creditsModal').classList.add('open'); $('#creditsModal').setAttribute('aria-hidden', 'false'); }
  function closeCredits() { state.creditsOpen = false; $('#creditsModal').classList.remove('open'); $('#creditsModal').setAttribute('aria-hidden', 'true'); }
  function onDockClick(tab) {
    if (state.nav.active) return;
    if (tab === 'map') { if (state.sheet) closeSheets(); return; }
    if (tab === 'routes') { if (state.sheet === 'routes') closeSheets(); else if (App.openRoutesSheet) App.openRoutesSheet(); return; }
    if (tab === 'transit') { if (state.sheet === 'transit') closeSheets(); else if (App.openTransitSheet) App.openTransitSheet(); }
  }
  window.handleAndroidBack = function () {
    if (state.creditsOpen) { closeCredits(); return true; }
    if ($('#picker').classList.contains('open')) { closePicker(); return true; }
    if (state.nav.active) { if (App.finishNavigation) App.finishNavigation(); return true; }
    if (state.sheet === 'transit' && state.transitView !== 'list') { if (App.openTransitSheet) App.openTransitSheet({ backToList: true }); return true; }
    if (state.sheet) { closeSheets(); return true; }
    return false;
  };

  // ---------- events + boot ----------
  function bindStaticEvents() {
    $('#searchTrigger').addEventListener('click', () => openPicker('search'));
    $('#btnLocate').addEventListener('click', onLocateClick);
    $('#zoomIn').addEventListener('click', () => state.map.zoomIn({ duration: 220 }));
    $('#zoomOut').addEventListener('click', () => state.map.zoomOut({ duration: 220 }));
    $('#btnOverlay').addEventListener('click', toggleOverlayFromMap);
    $('#btnNearby').addEventListener('click', onNearbyClick);
    $('#scrim').addEventListener('click', () => { if (Date.now() - state.pinReleasedAt > 500 || !state.pinMarker) closeSheets(); });
    $('#themeSeg').addEventListener('click', e => { const b = e.target.closest('[data-theme-choice]'); if (!b) return; localStorage.setItem('theme', b.dataset.themeChoice); location.reload(); });
    const chosen = localStorage.getItem('theme') || 'auto'; $$('#themeSeg [data-theme-choice]').forEach(b => b.classList.toggle('active', b.dataset.themeChoice === chosen));
    $$('#sheet-routes [data-close]').forEach(b => b.addEventListener('click', closeSheets));
    $('#categoryChips').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (b) setCategory(b.dataset.cat); });
    $('#carouselTrack').addEventListener('click', e => { const b = e.target.closest('[data-idx]'); if (b) { const p = state.carouselItems[+b.dataset.idx]; if (p) openPlaceSheet(p); } });
    $('#placeContent').addEventListener('click', onPlaceContentClick);
    $('#dock').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) onDockClick(b.dataset.tab); });
    $('#pickerBack').addEventListener('click', closePicker);
    $('#pickerClear').addEventListener('click', () => { const i = $('#pickerInput'); i.value = ''; i.focus(); renderPickerBody(''); });
    $('#pickerInput').addEventListener('input', onPickerInput);
    $('#pickerInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const first = state.picker.results[0]; if (first) pickResult(first); } });
    $('#pickerBody').addEventListener('click', onPickerBodyClick);
    $('#creditsClose').addEventListener('click', closeCredits);
    const aboutBtn = $('#aboutBtn'); if (aboutBtn) aboutBtn.addEventListener('click', openCredits);
    $('#creditsModal').addEventListener('click', e => { if (e.target.id === 'creditsModal') closeCredits(); });
    window.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); if (!state.nav.active && !$('#picker').classList.contains('open')) openPicker('search'); return; }
      if (e.key === 'Escape') {
        if (state.creditsOpen) closeCredits();
        else if ($('#picker').classList.contains('open')) closePicker();
        else if (state.nav.active) { if (App.finishNavigation) App.finishNavigation(); }
        else if (state.sheet) closeSheets();
      }
    });
  }

  async function boot() {
    bindStaticEvents();
    updateSplash('Loading the offline map…');
    try {
      await initMap();
      updateSplash('Loading places, lines, timetables and bus stops…');
      const [transit, placesData, busData, busNet, ferryNet] = await Promise.all([fetchJson('data/transit.json'), fetchJson('data/places.json'), fetchJson('data/bus-stops.json.gz'), fetchJson('data/bus-network.json.gz'), fetchJson('data/ferry-network.json')]);
      state.lines = transit.lines || []; state.piers = transit.piers || []; state.ferryLanes = transit.ferryLanes || [];
      state.osmPlaces = placesData.places || []; state.bus = busData || { stops: [], routes: [] }; state.busNet = busNet || null;
      state.ferryNet = ferryNet; if (busNet) busNet.ferry = ferryNet;
      state.stationGroups = buildStationGroups();
      buildSearchIndex();
      addMapOverlays();
      state.exploreItems = exploreItemsFor('all');
      state.carouselItems = state.exploreItems.slice();
      renderCategoryChips(); renderCarousel(); renderPlaceMarkers();
      updateOverlayButton(); updateDock('map');
      if (App.updateRouteForm) App.updateRouteForm();
      if (App.preparePlanner) App.preparePlanner();
      updateSplash('Almost ready…');
      await new Promise(r => setTimeout(r, 260));
      hideSplash();
      setTimeout(() => { R.ensureRoads().catch(err => console.warn('Routing preload failed:', err)); }, 900);
    } catch (err) {
      console.error('Boot failed:', err);
      showSplashError(err && err.message ? err.message : String(err));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
