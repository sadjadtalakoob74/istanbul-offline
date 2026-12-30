#!/usr/bin/env python3
"""Build offline walking/driving routing graphs and POI data from the Istanbul OSM PBF.

Run with: PYTHONPATH=/tmp/pylibs python3 scripts/build_network.py
Inputs:  data-src/istanbul.osm.pbf
Outputs: app/src/main/assets/data/roads.json.gz, data/osm_pois.json, data/network_stats.json
"""
import gzip
import json
import math
import os
import sys
import time
from collections import defaultdict

import osmium

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PBF = os.path.join(ROOT, "data-src", "istanbul.osm.pbf")
OUT = os.path.join(ROOT, "app", "src", "main", "assets", "data")
os.makedirs(OUT, exist_ok=True)

R = 6371008.8

DRIVE_SPEED = {
    "motorway": 92, "motorway_link": 55,
    "trunk": 75, "trunk_link": 45,
    "primary": 55, "primary_link": 35,
    "secondary": 45, "secondary_link": 30,
    "tertiary": 38, "tertiary_link": 25,
    "unclassified": 32, "residential": 26, "living_street": 14, "service": 13,
}
WALK_SPEED = {
    "footway": 4.7, "pedestrian": 4.7, "steps": 3.0, "path": 4.1, "track": 4.2,
    "cycleway": 4.5, "living_street": 4.6, "residential": 4.7, "service": 4.5,
    "unclassified": 4.6, "tertiary": 4.6, "tertiary_link": 4.5,
    "secondary": 4.5, "secondary_link": 4.4, "primary": 4.4, "primary_link": 4.3,
    "trunk": 4.2, "trunk_link": 4.2, "corridor": 4.6, "elevator": 4.0,
}
WALK_KINDS = set(WALK_SPEED)
DRIVE_KINDS = set(DRIVE_SPEED)

POI_CATS = {
    "tourism": {"attraction", "museum", "viewpoint", "gallery", "zoo", "theme_park", "aquarium", "artwork", "information"},
    "historic": {"castle", "monument", "memorial", "ruins", "archaeological_site", "city_gate", "fort", "manor", "palace", "tomb", "battlefield"},
    "amenity": {"ferry_terminal", "marketplace", "theatre", "university", "hospital", "townhall", "library", "planetarium", "conference_centre"},
    "leisure": {"park", "garden", "marina", "nature_reserve"},
    "shop": {"mall", "department_store"},
    "railway": {"station"},
    "aeroway": {"aerodrome"},
}


def hav(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(min(1.0, math.sqrt(a)))


def poi_kind(tags):
    """Return (category, subtype) when a feature should be kept as a searchable place."""
    for k, vals in POI_CATS.items():
        v = tags.get(k)
        if v in vals:
            if k == "tourism" and v == "information":
                if tags.get("tourism") == "information" and tags.get("information") not in ("office", "map", "board"):
                    continue
            return k, v
    if tags.get("amenity") == "place_of_worship":
        if tags.get("wikidata") or tags.get("wikipedia") or tags.get("heritage") or tags.get("tourism") == "attraction" or tags.get("start_date"):
            return "worship", tags.get("religion", "place_of_worship")
    return None


def clean_name(name):
    if not name:
        return None
    name = " ".join(str(name).split())
    return name if 1 < len(name) <= 90 else None


class FirstPass(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.drive_ways = []
        self.walk_ways = []
        self.needed = set()
        self.poi_nodes = []
        self.poi_ways = []
        self.unresolved_poi_ways = []

    def way(self, w):
        tags = w.tags
        refs = [nd.ref for nd in w.nodes]
        if len(refs) < 2:
            return
        hw = tags.get("highway")
        if hw and hw not in ("construction", "proposed", "platform", "bus_stop", "raceway", "rest_area", "services"):
            if tags.get("area") != "yes":
                name = clean_name(tags.get("name"))
                access = (tags.get("access") or "").lower()
                # Driving
                if hw in DRIVE_KINDS and access not in ("no", "private") and (tags.get("motor_vehicle") or "").lower() not in ("no", "private") and (tags.get("motorcar") or "").lower() not in ("no", "private"):
                    ow = (tags.get("oneway") or "").lower()
                    oneway = 0
                    if ow in ("yes", "true", "1"):
                        oneway = 1
                    elif ow in ("-1", "reverse"):
                        oneway = -1
                    elif tags.get("junction") == "roundabout":
                        oneway = 1
                    speed = DRIVE_SPEED[hw]
                    if tags.get("service") == "parking_aisle":
                        speed = 8
                    self.drive_ways.append((refs, name or "", speed, oneway))
                    self.needed.update(refs)
                # Walking
                wok = hw in WALK_KINDS and access not in ("no", "private") and (tags.get("foot") or "").lower() not in ("no", "private")
                if wok:
                    speed = WALK_SPEED[hw]
                    if hw == "footway" and tags.get("footway") == "sidewalk":
                        speed = 4.9
                    self.walk_ways.append((refs, name or "", speed))
                    self.needed.update(refs)
        pk = poi_kind(tags)
        if pk and clean_name(tags.get("name")):
            self.unresolved_poi_ways.append((refs, dict(tags), pk[0], pk[1]))

    def node(self, n):
        pk = poi_kind(n.tags)
        if pk and clean_name(n.tags.get("name")):
            self.poi_nodes.append((n.tags.get("name"), n.location.lat, n.location.lon, pk[0], pk[1], {k: n.tags.get(k) for k in ("wikipedia", "wikidata", "description", "opening_hours", "website", "phone", "religion", "denomination", "start_date", "heritage") if n.tags.get(k)}))


class SecondPass(osmium.SimpleHandler):
    def __init__(self, needed):
        super().__init__()
        self.needed = needed
        self.coords = {}

    def node(self, n):
        if n.id in self.needed:
            self.coords[n.id] = (round(n.location.lat, 6), round(n.location.lon, 6))


def build_graph(ways, coords, mode):
    names = []
    name_ids = {}
    node_index = {}
    nodes = []
    # raw directed edges grouped by node index
    adj = defaultdict(list)
    missing = 0
    total_len = 0.0

    def nid(ref):
        i = node_index.get(ref)
        if i is None:
            i = len(nodes)
            node_index[ref] = i
            nodes.append(coords[ref])
        return i

    for way in ways:
        if mode == "drive":
            refs, name, speed, oneway = way
        else:
            refs, name, speed = way
            oneway = 0
        name = name or ""
        ni = name_ids.get(name)
        if ni is None:
            ni = len(names)
            name_ids[name] = ni
            names.append(name)
        prev = None
        for ref in refs:
            c = coords.get(ref)
            if c is None:
                missing += 1
                prev = None
                continue
            if prev is not None and prev != ref:
                a_lat, a_lon = coords[prev]
                b_lat, b_lon = c
                d = hav(a_lat, a_lon, b_lat, b_lon)
                if 0.3 < d < 60000:
                    total_len += d
                    u = nid(prev)
                    v = nid(ref)
                    t = d / (speed / 3.6)
                    if mode == "drive":
                        t *= 1.18  # traffic-light / congestion allowance
                    tv = max(1, int(round(t)))
                    dm = max(1, int(round(d)))
                    if oneway >= 0:
                        adj[u].append((v, tv, dm, ni))
                    if oneway <= 0 and mode == "drive":
                        adj[v].append((u, tv, dm, ni))
                    if mode == "walk":
                        adj[v].append((u, tv, dm, ni))
            prev = ref

    # CSR layout
    n = len(nodes)
    head = [0] * (n + 1)
    to, tim, dist, nm = [], [], [], []
    for u in range(n):
        lst = adj.get(u)
        if lst:
            for v, t, d, k in lst:
                to.append(v)
                tim.append(t)
                dist.append(d)
                nm.append(k)
        head[u + 1] = len(to)
    graph = {
        "lat": [round(c[0], 6) for c in nodes],
        "lon": [round(c[1], 6) for c in nodes],
        "head": head,
        "to": to,
        "time": tim,
        "dist": dist,
        "name": nm,
        "names": names,
    }
    stats = {"nodes": n, "nodes_source": len(nodes), "edges": len(to), "ways": len(ways), "names": len(names), "length_km": round(total_len / 1000), "missing_node_refs": missing}
    return graph, stats


def main():
    t0 = time.time()
    print("Pass 1: collecting ways and POIs...", flush=True)
    p1 = FirstPass()
    p1.apply_file(PBF)
    print(f"  drive ways={len(p1.drive_ways)} walk ways={len(p1.walk_ways)} needed nodes={len(p1.needed)} poi nodes={len(p1.poi_nodes)} poi ways={len(p1.poi_ways)} raw_poi_ways={len(p1.unresolved_poi_ways)}", flush=True)

    print("Pass 2: reading road node coordinates...", flush=True)
    p2 = SecondPass(p1.needed)
    p2.apply_file(PBF)
    coords = p2.coords
    print(f"  coords={len(coords)} ({time.time() - t0:.1f}s)", flush=True)

    print("Building walking graph...", flush=True)
    walk, walk_stats = build_graph(p1.walk_ways, coords, "walk")
    print("  ", walk_stats, f"({time.time() - t0:.1f}s)", flush=True)
    print("Building driving graph...", flush=True)
    drive, drive_stats = build_graph(p1.drive_ways, coords, "drive")
    print("  ", drive_stats, f"({time.time() - t0:.1f}s)", flush=True)

    with gzip.open(os.path.join(OUT, "roads.json.gz"), "wt", encoding="utf-8", compresslevel=6) as f:
        json.dump({"walk": walk, "drive": drive}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"  roads.json.gz = {os.path.getsize(os.path.join(OUT, 'roads.json.gz')) / 1e6:.2f} MB", flush=True)

    # POI ways: centroid from available road/POI way coordinates. Add needed coords by a tiny third pass.
    poi_refs = set()
    for refs, tags, cat, sub in p1.unresolved_poi_ways:
        poi_refs.update(refs[:80])
    need_more = poi_refs - set(coords)
    if need_more:
        p3 = SecondPass(need_more)
        p3.apply_file(PBF)
        coords.update(p3.coords)

    pois = []
    for name, lat, lon, cat, sub, extra in p1.poi_nodes:
        n = clean_name(name)
        if n:
            pois.append({"name": n, "lat": round(lat, 5), "lon": round(lon, 5), "cat": cat, "sub": sub, **extra})
    for refs, tags, cat, sub in p1.unresolved_poi_ways:
        pts = [coords[r] for r in refs[:80] if r in coords]
        if not pts:
            continue
        lat = sum(p[0] for p in pts) / len(pts)
        lon = sum(p[1] for p in pts) / len(pts)
        n = clean_name(tags.get("name"))
        if n:
            extra = {k: tags.get(k) for k in ("wikipedia", "wikidata", "description", "opening_hours", "website", "phone", "religion", "denomination", "start_date", "heritage") if tags.get(k)}
            pois.append({"name": n, "lat": round(lat, 5), "lon": round(lon, 5), "cat": cat, "sub": sub, **extra})

    # Deduplicate by normalized name + coarse location; prefer richer records.
    def norm(s):
        return " ".join(s.lower().replace("i̇", "i").split())

    pois.sort(key=lambda p: (-(bool(p.get("wikipedia")) + bool(p.get("wikidata")) + bool(p.get("description")) + bool(p.get("heritage"))), len(p["name"])))
    kept = []
    seen = set()
    grid = defaultdict(list)
    for p in pois:
        key = norm(p["name"])
        gx, gy = int(p["lat"] * 500), int(p["lon"] * 300)
        dup = False
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for q in grid.get((gx + dx, gy + dy), []):
                    if q[0] == key and hav(p["lat"], p["lon"], q[1]["lat"], q[1]["lon"]) < 160:
                        dup = True
                        break
                if dup:
                    break
            if dup:
                break
        if dup:
            continue
        grid[(gx, gy)].append((key, p))
        kept.append(p)

    print("POIs kept:", len(kept), "of", len(pois), flush=True)
    with open(os.path.join(OUT, "osm_pois.json"), "w", encoding="utf-8") as f:
        json.dump(kept, f, ensure_ascii=False, separators=(",", ":"))

    with open(os.path.join(OUT, "network_stats.json"), "w") as f:
        json.dump({"walk": walk_stats, "drive": drive_stats, "pois": len(kept), "seconds": round(time.time() - t0, 1)}, f, indent=2)
    print("Done in", round(time.time() - t0, 1), "s", flush=True)


if __name__ == "__main__":
    main()
