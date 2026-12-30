#!/usr/bin/env node
/* Builds the offline ferry timetable from the IBB public-transport GTFS and gives the Metrobüs
 * line its real road shape from OpenStreetMap.
 *
 * Input:  data-src/ibb/ferry_*.csv, data-src/ibb/osm_routes.json (made by scripts/prepare_gtfs.mjs)
 * Output: app/src/main/assets/data/ferry-network.json
 *   { lines:    [{name, operator, color}],
 *     stops:    [[name, lat, lon]],
 *     patterns: [[lineIdx, headsign, stopIdx[], offsetsSec[], departureLists[][], listOfDay[7], shape[[lat,lon]]]] }
 *   listOfDay is indexed by weekday (0 = Sunday) and points into departureLists.
 * Run: node scripts/build_ferry.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.dirname(import.meta.dirname), raw = path.join(root, 'data-src/ibb');
const data = path.join(root, 'app/src/main/assets/data');
const OPERATORS = { 6: 'Şehir Hatları', 20: 'İDO', 48: 'Turyol', 33: 'Dentur' };
const COLOR = '#1A8FB8';

const rad = Math.PI / 180;
const dist = (a, b) => {
  const h = Math.sin((b[0] - a[0]) * rad / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2;
  return 12742017.6 * Math.asin(Math.sqrt(h));
};
const lengthOf = p => p.reduce((s, q, i) => i ? s + dist(p[i - 1], q) : 0, 0);
const title = s => s.toLocaleLowerCase('tr').replace(/(^|[\s\-–./(])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('tr')).replace(/\s+/g, ' ').trim();
const round = p => [+p[0].toFixed(5), +p[1].toFixed(5)];

function simplify(p, tol) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]], kx = 111320 * Math.cos(41 * rad), ky = 110540;
  while (stack.length) {
    const [a, b] = stack.pop(); let max = 0, at = -1;
    const ax = p[a][1] * kx, ay = p[a][0] * ky, dx = p[b][1] * kx - ax, dy = p[b][0] * ky - ay, L = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const px = p[i][1] * kx - ax, py = p[i][0] * ky - ay, t = L ? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy); if (d > max) { max = d; at = i; }
    }
    if (max > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
function densify(p) {
  const out = [p[0]];
  for (let i = 1; i < p.length; i++) {
    const n = Math.max(1, Math.ceil(dist(p[i - 1], p[i]) / 150));
    for (let k = 1; k <= n; k++) out.push([p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k / n, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k / n]);
  }
  return out;
}
// A shape is only usable when every stop lies near it, in travel order.
function follows(shape, pts, maxM) {
  let from = 0;
  for (const p of pts) {
    let best = -1, bd = Infinity;
    for (let i = from; i < shape.length; i++) { const d = dist(shape[i], p); if (d < bd) { bd = d; best = i; } }
    if (bd > maxM) return false; from = best;
  }
  return true;
}

// ---------- ferries ----------
const read = f => {
  const [head, ...rows] = new TextDecoder('windows-1254').decode(fs.readFileSync(path.join(raw, `ferry_${f}.csv`))).trim().split(/\r?\n/).map(l => l.split(','));
  return rows.map(r => Object.fromEntries(head.map((k, i) => [k, r[i]])));
};
const sec = t => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + (s || 0); };
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Seasonal services that ended years ago are dropped; the current ones all end on 2024-12-31 in the feed.
const services = new Map(read('calendar').filter(c => c.end_date >= '20241231').map(c => [c.service_id, DAYS.map(d => c[d] === '1')]).filter(c => c[1].some(Boolean)));
// The feed switches the Sirkeci–Harem car ferry (route 3880) off except on Saturdays, although its Sunday times are
// present (service 46). Restore Sunday, and use the Saturday half-hourly service (45) for weekdays, which have no times.
const CAR_FERRY = '3880', CAR_FERRY_DAYS = { 45: [false, true, true, true, true, true, true], 46: [true, false, false, false, false, false, false] };
const runsOn = t => (t.route_id === CAR_FERRY && CAR_FERRY_DAYS[t.service_id]) || services.get(t.service_id);
const routes = new Map(read('routes').filter(r => r.route_type === '4' && OPERATORS[r.agency_id] && !/TURU|FEST/i.test(r.route_long_name)).map(r => [r.route_id, r]));
const trips = new Map(read('trips').filter(t => routes.has(t.route_id) && runsOn(t)).map(t => [t.trip_id, { ...t, times: [] }]));
for (const s of read('stop_times')) trips.get(s.trip_id)?.times.push(s);
const freq = Map.groupBy(read('frequencies'), f => f.trip_id);
const rawStops = new Map(read('stops').map(s => [s.stop_id, s]));
const shapes = Map.groupBy(read('shapes'), s => s.shape_id);

const stops = [], lines = [], patterns = [];
function stopIndex(id) {
  const s = rawStops.get(id); if (!s) return -1;
  const name = title(s.stop_name.replace(/\s*(Şehir\s*Hatları|ŞH\.?|İskelesi|\(?TURYOL\)?|DENTUR)\s*$/i, ''))
    .replace(/Kadıköy2\(Çayırbaşı\)/, 'Kadıköy Çayırbaşı').replace(/ (Şh\. \(Arabalı Vapur\)|Camlı İskele)$/, '');
  const p = [+s.stop_lat, +s.stop_lon];
  if (!(p[0] > 40.7 && p[0] < 41.5)) return -1;
  let i = stops.findIndex(x => x[0] === name && dist([x[1], x[2]], p) < 250);
  if (i < 0) { i = stops.length; stops.push([name, ...round(p)]); }
  return i;
}
function lineIndex(operator, name) {
  let i = lines.findIndex(l => l.operator === operator && l.name === name);
  if (i < 0) { i = lines.length; lines.push({ name, operator, color: COLOR }); }
  return i;
}

const groups = new Map();
for (const t of trips.values()) {
  t.times.sort((a, b) => a.stop_sequence - b.stop_sequence);
  const seq = []; // [stop index, seconds]
  for (const s of t.times) { const i = stopIndex(s.stop_id); if (i >= 0 && (!seq.length || seq.at(-1)[0] !== i)) seq.push([i, sec(s.departure_time)]); }
  if (seq.length < 2) continue;
  const operator = OPERATORS[routes.get(t.route_id).agency_id], key = operator + '|' + seq.map(s => s[0]).join(',');
  let g = groups.get(key);
  if (!g) groups.set(key, g = { operator, ids: seq.map(s => s[0]), shapeId: t.shape_id, offs: [], days: DAYS.map(() => new Set()) });
  g.offs.push(seq.map(s => s[1] - seq[0][1]));
  const starts = [];
  if (freq.has(t.trip_id)) for (const f of freq.get(t.trip_id)) for (let s = sec(f.start_time); s < sec(f.end_time); s += +f.headway_secs || 86400) starts.push(s);
  else starts.push(Math.floor(seq[0][1] / 60) * 60);
  runsOn(t).forEach((runs, d) => { if (runs) starts.forEach(s => g.days[d].add(s)); });
}

let estimated = 0;
for (const g of groups.values()) {
  const pts = g.ids.map(i => [stops[i][1], stops[i][2]]);
  let shape = pts;
  const sh = (shapes.get(g.shapeId) || []).sort((a, b) => a.shape_pt_sequence - b.shape_pt_sequence).map(s => [+s.shape_pt_lat, +s.shape_pt_lon]);
  if (sh.length > 1) for (const c of [densify(sh), densify(sh).reverse()]) if (follows(c, pts, 350)) { shape = simplify(c, 5); break; }

  // Use the median trip; replace leg times that no ferry could do.
  g.offs.sort((a, b) => a.at(-1) - b.at(-1));
  let offs = g.offs[g.offs.length >> 1];
  const kmh = lengthOf(shape) / 1000 / (offs.at(-1) / 3600);
  if (!(kmh > 5 && kmh < 60) || offs.some((o, i) => i && o <= offs[i - 1])) {
    estimated++; let t = 0; offs = pts.map((p, i) => i ? t += Math.round(dist(pts[i - 1], p) * 1.1 / (21 / 3.6) + 150) : 0);
  }

  const names = g.ids.map(i => stops[i][0]), ring = names[0] === names.at(-1);
  const name = ring ? names.slice(0, -1).join(' – ') : [names[0], names.at(-1)].sort((a, b) => a.localeCompare(b, 'tr')).join(' – ');
  const lists = [], listOfDay = g.days.map(d => {
    const list = [...d].sort((a, b) => a - b), k = lists.findIndex(l => l.join() === list.join());
    return k >= 0 ? k : lists.push(list) - 1;
  });
  patterns.push([lineIndex(g.operator, name), ring ? names.at(-2) : names.at(-1), g.ids, offs, lists, listOfDay, shape.map(round)]);
}
fs.writeFileSync(path.join(data, 'ferry-network.json'), JSON.stringify({ source: 'IBB public transport GTFS, valid to 2024-12-31', lines, stops, patterns }));
console.log('ferries:', lines.length, 'lines', stops.length, 'stops', patterns.length, 'patterns', estimated, 'with estimated sailing times');

// ---------- Metrobüs road shape ----------
{
  const file = path.join(data, 'transit.json'), transit = JSON.parse(fs.readFileSync(file, 'utf8'));
  const line = transit.lines.find(l => l.type === 'metrobus'), pts = line.stations.map(s => [s.lat, s.lon]);
  const osm = JSON.parse(fs.readFileSync(path.join(raw, 'osm_routes.json'), 'utf8')).elements.filter(e => e.tags?.ref === '34G');
  let done = false;
  for (const r of osm) {
    const left = r.members.filter(m => m.type === 'way' && !/platform/.test(m.role) && m.geometry).map(m => m.geometry.map(g => [g.lat, g.lon]));
    const first = r.members.find(m => m.type === 'node'); let cur = [first.lat, first.lon]; const joined = [];
    while (left.length) {
      let bi = 0, bd = Infinity, rev = false;
      left.forEach((w, i) => { const a = dist(cur, w[0]), b = dist(cur, w.at(-1)); if (a < bd) { bd = a; bi = i; rev = false; } if (b < bd) { bd = b; bi = i; rev = true; } });
      if (joined.length && bd > 400) break;
      const w = left.splice(bi, 1)[0]; if (rev) w.reverse(); joined.push(...w); cur = joined.at(-1);
    }
    const shape = densify(joined);
    if (dist(shape[0], pts[0]) > dist(shape.at(-1), pts[0])) shape.reverse();
    if (!follows(shape, pts, 250)) continue;
    line.geo = simplify(shape, 4).map(round); done = true; break;
  }
  console.log('metrobus shape:', done ? line.geo.length + ' points' : 'unchanged');
  if (done) fs.writeFileSync(file, JSON.stringify(transit));
}
