#!/usr/bin/env node
/* Fetches Istanbul hotels, hostels, guest houses, motels and aparthotels from OpenStreetMap
 * via Overpass API and merges them into app/src/main/assets/data/places.json.
 * Run: node scripts/build_hotels.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.dirname(import.meta.dirname);
const placesPath = path.join(root, 'app/src/main/assets/data/places.json');
const query = `[out:json][timeout:180];
(
  node["tourism"~"^(hotel|hostel|guest_house|motel|apartment|aparthotel)$"]["name"](40.75,28.0,41.45,29.60);
  way["tourism"~"^(hotel|hostel|guest_house|motel|apartment|aparthotel)$"]["name"](40.75,28.0,41.45,29.60);
  relation["tourism"~"^(hotel|hostel|guest_house|motel|apartment|aparthotel)$"]["name"](40.75,28.0,41.45,29.60);
);
out center tags;`;

const endpoints = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

let data = null;
for (const url of endpoints) {
  try {
    console.log('Querying', url);
    const res = await fetch(url, {
      method: 'POST',
      body: new URLSearchParams({ data: query }),
      headers: { 'User-Agent': 'istanbul-offline-build' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    data = await res.json();
    break;
  } catch (err) {
    console.warn(url, 'failed:', err.message);
  }
}
if (!data || !Array.isArray(data.elements)) throw new Error('Could not fetch hotels from Overpass');

const placesFile = JSON.parse(fs.readFileSync(placesPath, 'utf8'));
const existing = placesFile.places.filter(p => p.group !== 'hotel');
const seen = new Set(existing.map(p => p.name.toLowerCase() + '|' + p.lat.toFixed(3) + '|' + p.lon.toFixed(3)));

let added = 0;
for (const el of data.elements) {
  const tags = el.tags || {};
  const name = (tags.name || '').trim();
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (!name || typeof lat !== 'number' || typeof lon !== 'number') continue;
  const key = name.toLowerCase() + '|' + lat.toFixed(3) + '|' + lon.toFixed(3);
  if (seen.has(key)) continue;
  seen.add(key);

  const item = {
    name,
    lat: +lat.toFixed(5),
    lon: +lon.toFixed(5),
    group: 'hotel',
    kind: tags.tourism || 'hotel',
    src: 'osm',
  };
  const stars = tags.stars ? tags.stars + '★' : '';
  const addr = [tags['addr:district'] || tags['addr:suburb'], tags['addr:street']].filter(Boolean).join(', ');
  const desc = [stars, addr].filter(Boolean).join(' · ');
  if (desc) item.desc = desc;
  existing.push(item);
  added++;
}

placesFile.places = existing;
fs.writeFileSync(placesPath, JSON.stringify(placesFile));
console.log(`Added ${added} hotels/stays (total places: ${existing.length})`);
