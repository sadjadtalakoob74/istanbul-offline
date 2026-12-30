#!/usr/bin/env node
/* Checks the offline journey planner with real data. Run: node scripts/test_routing.mjs */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';

const assets = path.join(path.dirname(import.meta.dirname), 'app/src/main/assets');
const load = f => { const b = fs.readFileSync(path.join(assets, 'data', f)); return JSON.parse(f.endsWith('.gz') ? zlib.gunzipSync(b) : b); };
const window = {}; vm.runInNewContext(fs.readFileSync(path.join(assets, 'js/routing.js'), 'utf8'), { window, performance, setTimeout, console });
const R = window.IstanbulRouting, { lines } = load('transit.json'), net = Object.assign(load('bus-network.json.gz'), { ferry: load('ferry-network.json') });
const hhmm = s => { const m = Math.floor(s / 60); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const at = (h, m = 0, day = 2) => ({ sec: h * 3600 + m * 60, day });
const P = { Taksim: [41.0370, 28.9850], Kadikoy: [40.9907, 29.0230], Uskudar: [41.0265, 29.0155], Besiktas: [41.0425, 29.0070], Sultanahmet: [41.0060, 28.9760], IST: [41.2600, 28.7420], SAW: [40.9050, 29.3100], Buyukada: [40.8740, 29.1290], Avcilar: [40.9800, 28.7200], Zincirlikuyu: [41.0670, 29.0130] };
const pt = n => ({ name: n, lat: P[n][0], lon: P[n][1] });
let trips = 0;
function plan(a, b, clock, opts) {
  const t0 = performance.now(), r = R.transitOptions(lines, pt(a), pt(b), net, { clock, ...opts }), ms = performance.now() - t0;
  assert(!r.error, a + '-' + b + ': ' + r.error);
  console.log(`\n${a} - ${b}, day ${clock.day} ${hhmm(clock.sec)} (${Math.round(ms)} ms)`);
  for (const o of r.options) {
    trips++;
    let now = clock.sec;
    for (const l of o.legs) {
      assert(l.time >= -1, 'negative time'); assert(l.coords.length >= 2);
      if (l.kind === 'ride') {
        assert(l.board >= now - 1, 'boards before arriving at the stop'); now = l.alight;
        const straight = R.hav(l.from.lat, l.from.lon, l.to.lat, l.to.lon);
        assert(l.dist >= straight * 0.98 && l.dist < straight * 4 + 3000, `bad shape ${l.code} ${l.dist} ${straight}`);
      } else now += l.time;
    }
    assert(Math.abs(now - clock.sec - o.duration) < 90, `times do not add up: ${now - clock.sec} vs ${o.duration}`);
    console.log(`  ${o.label}: ${Math.round(o.duration / 60)} min, arrives ${hhmm(clock.sec + o.duration)} | ` + o.legs.map(l => l.kind === 'ride' ? `${l.type === 'ferry' ? l.operator : l.code} ${l.from.name}>${l.to.name} ${hhmm(l.board)}-${hhmm(l.alight)}` : `${l.kind} ${Math.round(l.dist)}m`).join(' | '));
  }
  return r.options;
}
const best = o => o[0].duration / 60, uses = (o, type) => o.some(x => x.legs.some(l => l.type === type));

assert(best(plan('Taksim', 'Kadikoy', at(12))) < 70);
assert(uses(plan('Besiktas', 'Kadikoy', at(12)), 'ferry'), 'Beşiktaş-Kadıköy should offer the ferry');
assert(uses(plan('Kadikoy', 'Buyukada', at(10)), 'ferry'), 'the island needs a ferry');
assert(best(plan('Sultanahmet', 'Taksim', at(12))) < 55);
assert(best(plan('IST', 'Taksim', at(12))) < 110);
assert(best(plan('SAW', 'Kadikoy', at(12))) < 100);
assert(uses(plan('Avcilar', 'Zincirlikuyu', at(9)), 'metrobus'));
assert(!uses(plan('Taksim', 'Kadikoy', at(12), { without: ['bus', 'ferry'] }), 'bus'));
plan('Taksim', 'Kadikoy', at(3)); plan('Taksim', 'Kadikoy', at(23, 50)); plan('Uskudar', 'Besiktas', at(14, 0, 0));
plan('Taksim', 'Zincirlikuyu', at(3, 0, 6));

const deps = R.departuresNear(lines, net, 41.0410, 29.0074, 400, ['ferry'], at(12), 3);
console.log('\nBeşiktaş pier 12:00:', deps.map(d => `${d.operator}>${d.headsign} ${d.times.map(hhmm)}`).join('; '));
assert(deps.length > 3 && deps.every(d => d.times.every((t, i) => t >= 12 * 3600 && (!i || t > d.times[i - 1]))));
const sat = R.departuresNear(lines, net, 41.0370, 28.9850, 300, ['bus'], at(12, 0, 6), 3), sun = R.departuresNear(lines, net, 41.0370, 28.9850, 300, ['bus'], at(12, 0, 0), 3);
assert(JSON.stringify(sat) !== JSON.stringify(sun), 'Saturday and Sunday must differ');
console.log(`\nAll checks passed (${trips} journeys).`, JSON.stringify(R.transitStats()));
