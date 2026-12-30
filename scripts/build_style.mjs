#!/usr/bin/env node
/* Builds app/src/main/assets/map/style.json from the Protomaps basemap layers.
 * One-time setup: npm install --no-save --no-package-lock @protomaps/basemaps
 * Run: node scripts/build_style.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { layers, namedFlavor } from '@protomaps/basemaps';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outFile = path.join(root, 'app', 'src', 'main', 'assets', 'map', 'style.json');

const flavor = namedFlavor('light');
// Cream, teal and coral palette that matches the rest of the app.
const replaceColors = (value, map) => {
  if (typeof value === 'string') return map[value] || value;
  if (Array.isArray(value)) return value.map(v => replaceColors(v, map));
  if (value && typeof value === 'object') {
    const o = {};
    for (const k of Object.keys(value)) o[k] = replaceColors(value[k], map);
    return o;
  }
  return value;
};

const palette = {
  '#cccccc': '#DCD5CB',
  '#e2dfda': '#F4F0E8',
  '#80deea': '#B9DCE7',
  'rgba(210, 239, 207, 1)': 'rgba(220, 235, 213, 1)',
  'rgba(230, 230, 230, 1)': 'rgba(240, 236, 229, 1)',
  'rgba(216, 239, 210, 1)': 'rgba(229, 238, 219, 1)',
  'rgba(234, 239, 210, 1)': 'rgba(231, 237, 215, 1)',
  'rgba(196, 231, 210, 1)': 'rgba(216, 232, 216, 1)',
  '#9cd3b4': '#CFE3CB',
  '#a0d9a0': '#D1E6CA',
  '#99d2bb': '#C9E1CC',
  '#e2e0d7': '#E9E1D2',
  '#e8e4d0': '#EFE6D2',
  '#dadbdf': '#E3E1DC',
  '#d5d5d5': '#DED8CF',
};

const fontMap = {
  'Noto Sans Regular': 'noto_sans_regular',
  'Noto Sans Medium': 'noto_sans_bold',
  'Noto Sans Bold': 'noto_sans_bold',
  'Noto Sans Italic': 'noto_sans_regular',
};
const mapFonts = v => {
  if (typeof v === 'string') return fontMap[v] || (v.startsWith('Noto Sans') ? (/Medium|Bold/.test(v) ? 'noto_sans_bold' : 'noto_sans_regular') : v);
  if (Array.isArray(v)) return v.map(mapFonts);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = mapFonts(v[k]);
    return o;
  }
  return v;
};

let ls = layers('protomaps', flavor, { lang: 'tr' });
// No sprite sheet is bundled, so drop the POI layer and all icon images. Core labels stay.
ls = ls.filter(l => l.id !== 'pois');
ls = ls.map(l => {
  const x = replaceColors(JSON.parse(JSON.stringify(l)), palette);
  if (x.layout) {
    delete x.layout['icon-image'];
    delete x.layout['icon-size'];
    delete x.layout['icon-offset'];
    delete x.layout['icon-allow-overlap'];
    if (x.layout['text-font']) x.layout['text-font'] = mapFonts(x.layout['text-font']);
    if (x.layout['text-field']) x.layout['text-field'] = mapFonts(x.layout['text-field']);
  }
  if (x.paint && x.paint['text-halo-color']) x.paint['text-halo-color'] = '#F7F3EC';
  if (x.id === 'background') x.paint = { 'background-color': '#DCE8EE' };
  if (x.id === 'earth') x.paint = { 'fill-color': '#F4F0E8' };
  if (x.id === 'water') x.paint = { 'fill-color': '#B9DCE7' };
  if (x.id === 'buildings') x.paint = { 'fill-color': '#DDD6CC', 'fill-opacity': 0.5 };
  if (x.id === 'roads_minor') x.paint['line-color'] = ['interpolate', ['exponential', 1.6], ['zoom'], 11, '#F3EFE8', 16, '#FFFFFF'];
  if (x.id === 'roads_major') x.paint['line-color'] = '#FFFFFF';
  if (x.id === 'roads_highway') x.paint['line-color'] = '#FFF8EC';
  if (x.id === 'places_locality' || x.id === 'places_region' || x.id === 'places_country') {
    x.paint['text-color'] = '#2E404D';
  }
  if (x.id === 'roads_labels_major' || x.id === 'roads_labels_minor') x.paint['text-color'] = '#4B5D69';
  if (x.id === 'water_label_ocean' || x.id === 'water_label_lakes') x.paint['text-color'] = '#4A7F96';
  if (x.id === 'boundaries' || x.id === 'boundaries_country') x.paint['line-color'] = '#C6BBAE';
  return x;
});

const style = {
  version: 8,
  name: 'İstanbul Offline',
  metadata: { 'istanbul:offline': true, 'istanbul:basemap': 'Protomaps Basemap (OpenStreetMap)' },
  glyphs: '__ORIGIN__/fonts/{fontstack}/{range}.pbf',
  sources: {
    protomaps: {
      type: 'vector',
      url: 'pmtiles://__ORIGIN__/map/Istanbul.pmtiles',
      minzoom: 0,
      maxzoom: 15,
      attribution: '© OpenStreetMap contributors · Protomaps',
    },
  },
  layers: ls,
};

fs.writeFileSync(outFile, JSON.stringify(style));
console.log(`Wrote ${outFile} with ${ls.length} layers, ${(fs.statSync(outFile).size / 1024).toFixed(0)} KB`);
