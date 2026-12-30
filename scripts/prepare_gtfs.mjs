#!/usr/bin/env node
/* Downloads the raw IBB Open Data files into data-src/ibb (only the missing ones) and rewrites
 * the İETT feed as standard GTFS text files in data-src/gtfs for scripts/build_bus.py.
 * The published İETT CSVs need three repairs: ';' separators, coordinates with thousands
 * separators ("410.191.700" = 41.0191700) and double-encoded Turkish letters in routes.csv.
 * Run: node scripts/prepare_gtfs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.dirname(import.meta.dirname), raw = path.join(root, 'data-src/ibb'), out = path.join(root, 'data-src/gtfs');
fs.mkdirSync(raw, { recursive: true }); fs.mkdirSync(out, { recursive: true });
const IETT = 'https://data.ibb.gov.tr/dataset/8540e256-6df5-4719-85bc-e64e91508ede/resource/';
const FERRY = 'https://data.ibb.gov.tr/dataset/121a9892-7945-419a-9b89-49f6083926df/resource/';
const files = {
  'iett_routes.csv': IETT + '46dbe388-c8c2-45c4-ac72-c06953de56a2/download/routes.csv',
  'iett_stops.csv': IETT + '2299bc82-983b-4bdf-8520-5cef8c555e29/download/stops.csv',
  'iett_trips.csv': IETT + '7ff49bdd-b0d2-4a6e-9392-b598f77f5070/download/trips.csv',
  // stop_times.csv is cut off at Excel's row limit; only the ZIP is complete.
  'iett_stop_times.zip': IETT + '80401c1c-c240-4a32-8f40-ef697100a681/download/stop_times.zip',
  'ferry_frequencies.csv': FERRY + 'a4c86ce6-64da-41e2-9584-5d83b5fb895c/download/frequencies.csv',
  'ferry_routes.csv': FERRY + '36b554c7-cae0-4b7e-978f-fc6a43664e88/download/routes.csv',
  'ferry_shapes.csv': FERRY + '83317085-aa56-41b0-9447-ea579567f2cb/download/shapes.csv',
  'ferry_stop_times.csv': FERRY + 'ac646b83-3b6f-4ca2-afb4-9071ab44d9af/download/stop_times.csv',
  'ferry_stops.csv': FERRY + 'd1f7c258-bbc1-406f-9ab2-7a7c1797c673/download/stops.csv',
  'ferry_trips.csv': FERRY + 'dcee1700-e59f-4a5f-8009-f602045a4507/download/trips.csv',
};
for (const [name, url] of Object.entries(files)) {
  const f = path.join(raw, name); if (fs.existsSync(f)) continue;
  console.log('downloading', name);
  const r = await fetch(url); if (!r.ok) throw new Error(name + ': HTTP ' + r.status);
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
}
const osm = path.join(raw, 'osm_routes.json');
if (!fs.existsSync(osm)) {
  console.log('downloading osm_routes.json');
  const q = '[out:json][timeout:180];relation["type"="route"]["route"="bus"]["ref"~"^34(A|AS|BZ|C|G|U|Z|T)?$"](40.75,28.0,41.40,29.60);out body geom;';
  const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': 'istanbul-offline-build' } });
  if (!r.ok) throw new Error('Overpass: HTTP ' + r.status);
  fs.writeFileSync(osm, await r.text());
}

const cp = new Map(); for (let i = 128; i < 256; i++) cp.set(new TextDecoder('windows-1252').decode(Uint8Array.of(i)), i);
const fix = s => { const b = [...s].map(c => cp.get(c) ?? c.codePointAt(0)); return b.some(x => x > 255) ? s : Buffer.from(b).toString('utf8'); };
const coord = s => { const d = s.replace(/\D/g, ''); return d.slice(0, 2) + '.' + d.slice(2); };
const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
const rows = f => fs.readFileSync(path.join(raw, f), 'utf8').replace(/^\ufeff/, '').trim().split(/\r?\n/).slice(1).map(l => l.split(';'));
const write = (f, head, list) => fs.writeFileSync(path.join(out, f), head.join(',') + '\n' + list.map(r => r.map(q).join(',')).join('\n') + '\n');
write('stops.txt', ['stop_id', 'stop_name', 'stop_desc', 'stop_lat', 'stop_lon', 'location_type'], rows('iett_stops.csv').map(s => [s[0], s[2], s[3], coord(s[4]), coord(s[5]), s[6]]));
write('routes.txt', ['route_id', 'route_short_name', 'route_long_name', 'route_desc'], rows('iett_routes.csv').map(r => [r[0], fix(r[2]), fix(r[3]), fix(r[5])]));
write('trips.txt', ['trip_id', 'route_id', 'service_id', 'trip_headsign', 'direction_id'], rows('iett_trips.csv').map(t => t.slice(0, 5)));
execFileSync('unzip', ['-o', '-q', path.join(raw, 'iett_stop_times.zip'), 'stop_times.txt', '-d', out]);
console.log('GTFS ready in', path.relative(root, out));
