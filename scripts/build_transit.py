#!/usr/bin/env python3
"""Build offline transit, ferry, bus-stop and place datasets.

Inputs: data-src/map.json (İBB / Metro İstanbul data compiled by MetroFlow),
        data-src/gtfs (İETT GTFS via İBB Open Data / YolAtlas conversion),
        app/src/main/assets/data/osm_pois.json
Outputs in app/src/main/assets/data/: transit.json, bus-stops.json.gz, places.json
"""
import csv
import gzip
import json
import math
import os
import re
import time
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data-src")
OUT = os.path.join(ROOT, "app", "src", "main", "assets", "data")

LINE_META = {
    "M1A": ("Yenikapı – Atatürk Havalimanı", "metro"),
    "M1B": ("Yenikapı – Kirazlı Bağcılar", "metro"),
    "M2": ("Yenikapı – Hacıosman", "metro"),
    "M2A": ("Sanayi Mahallesi – Seyrantepe", "metro"),
    "M3": ("Bakırköy Sahil – Kayaşehir Merkez", "metro"),
    "M4": ("Kadıköy – Sabiha Gökçen Havalimanı", "metro"),
    "M5": ("Üsküdar – Sultanbeyli", "metro"),
    "M6": ("Levent – Boğaziçi Üniversitesi", "metro"),
    "M7": ("Yıldız – Mahmutbey", "metro"),
    "M8": ("Bostancı – Parseller", "metro"),
    "M9": ("Ataköy – Olimpiyat", "metro"),
    "M11": ("Gayrettepe – Halkalı", "metro"),
    "M12": ("Kazım Karabekir – 60. Yıl Parkı", "metro"),
    "Marmaray": ("Gebze – Halkalı", "marmaray"),
    "Metrobüs": ("Beylikdüzü Son Durak – Söğütlüçeşme", "metrobus"),
    "T1": ("Bağcılar – Kabataş", "tram"),
    "T2": ("Taksim – Tünel", "tram"),
    "T3": ("İskele Cami – Kadıköy İDO", "tram"),
    "T4": ("Topkapı – Mescid-i Selam", "tram"),
    "T5": ("Eminönü – Alibeyköy Cep Otogarı", "tram"),
    "T6": ("Sirkeci – Kazlıçeşme", "tram"),
    "F1": ("Taksim – Kabataş", "funicular"),
    "F2": ("Karaköy – Beyoğlu", "funicular"),
    "F3": ("Seyrantepe – Vadistanbul", "funicular"),
    "F4": ("Boğaziçi Üniversitesi – Aşiyan", "funicular"),
    "TF1": ("Maçka – Taşkışla", "cablecar"),
    "TF2": ("Eyüp – Piyer Loti", "cablecar"),
}
TYPE_LABEL = {
    "metro": "Metro", "marmaray": "Marmaray", "metrobus": "Metrobüs", "tram": "Tram",
    "funicular": "Funicular", "cablecar": "Cable car", "ferry": "Ferry",
}
TYPE_SPEED = {"metro": 38, "marmaray": 48, "metrobus": 27, "tram": 21, "funicular": 16, "cablecar": 12, "ferry": 20}
TYPE_WAIT = {"metro": 4.5, "marmaray": 6.5, "metrobus": 4.5, "tram": 5, "funicular": 6, "cablecar": 7, "ferry": 18}
R = 6371008.8


def hav(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(min(1.0, math.sqrt(a)))


def clean(s):
    return " ".join(str(s or "").split())


def natural_key(s):
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", s.lower())]


def build_lines():
    D = json.load(open(os.path.join(SRC, "map.json"), encoding="utf-8"))
    lines = []
    for l in D["lines"]:
        code = l["code"]
        name, typ = LINE_META.get(code, (code, "metro"))
        geo = [[round(p[0], 6), round(p[1], 6)] for p in l["geo"]]
        stations = []
        for s in l["stations"]:
            stations.append({
                "name": clean(s[0]), "lat": round(s[1], 6), "lon": round(s[2], 6),
                "hub": bool(s[3]), "slug": s[4] if len(s) > 4 else "",
                "open": not (len(s) > 5 and s[5] == 1),
            })
        length = sum(hav(geo[i][0], geo[i][1], geo[i + 1][0], geo[i + 1][1]) for i in range(len(geo) - 1))
        minutes = max(2, round(length / 1000 / (TYPE_SPEED[typ] * 0.82) * 60 + len(stations) * 0.35))
        lines.append({
            "code": code, "name": name, "type": typ, "typeLabel": TYPE_LABEL[typ],
            "color": l["color"], "geo": geo, "stations": stations,
            "lengthKm": round(length / 1000, 1), "minutes": minutes,
        })
    order = {"metro": 0, "marmaray": 1, "metrobus": 2, "tram": 3, "funicular": 4, "cablecar": 5}
    lines.sort(key=lambda x: (order[x["type"]], natural_key(x["code"])))
    # Ferry lanes (the sea polylines in the source are [lon, lat]); keep the ones near Istanbul.
    ferry_lanes = []
    for lane in D.get("sea", []):
        pts = [[round(p[1], 5), round(p[0], 5)] for p in lane if 27.2 < p[0] < 30.2 and 40.4 < p[1] < 41.5]
        if len(pts) >= 2:
            ferry_lanes.append(pts)
    return lines, ferry_lanes


def build_bus_stops():
    gtfs = os.path.join(SRC, "gtfs")
    routes = {}
    with open(os.path.join(gtfs, "routes.txt"), encoding="utf-8-sig", newline="") as f:
        r = csv.DictReader(f)
        for row in r:
            short = clean(row.get("route_short_name")) or clean(row.get("route_long_name"))
            if short:
                routes[row["route_id"]] = short
    print("  routes", len(routes), flush=True)
    trip_to_route = {}
    with open(os.path.join(gtfs, "trips.txt"), encoding="utf-8-sig", newline="") as f:
        r = csv.DictReader(f)
        for row in r:
            short = routes.get(row.get("route_id"))
            if short:
                trip_to_route[row["trip_id"]] = short
    print("  trips", len(trip_to_route), flush=True)
    stop_routes = defaultdict(set)
    t = time.time()
    with open(os.path.join(gtfs, "stop_times.txt"), encoding="utf-8-sig", newline="") as f:
        r = csv.reader(f)
        header = next(r)
        ti, si = header.index("trip_id"), header.index("stop_id")
        n = 0
        for row in r:
            if len(row) <= max(ti, si):
                continue
            short = trip_to_route.get(row[ti])
            if short:
                stop_routes[row[si]].add(short)
            n += 1
    print("  stop_times", n, "in", round(time.time() - t, 1), "s", flush=True)
    stops = []
    used_routes = set()
    with open(os.path.join(gtfs, "stops.txt"), encoding="utf-8-sig", newline="") as f:
        r = csv.DictReader(f)
        for row in r:
            if (row.get("location_type") or "0") not in ("0", ""):
                continue
            try:
                lat, lon = float(row["stop_lat"]), float(row["stop_lon"])
            except Exception:
                continue
            if not (40.70 < lat < 41.42 and 27.60 < lon < 30.10):
                continue
            name = clean(row.get("stop_name"))
            if not name:
                continue
            rlist = sorted(stop_routes.get(row["stop_id"], set()), key=natural_key)
            used_routes.update(rlist)
            stops.append([name, round(lat, 5), round(lon, 5), ",".join(rlist[:18])])
    print("  bus stops", len(stops), "bus routes", len(used_routes), flush=True)
    return {"stops": stops, "routes": sorted(used_routes, key=natural_key)}


def group_for(cat, sub):
    if cat == "tourism":
        return "museum" if sub == "museum" else "sight"
    if cat == "historic":
        return "sight"
    if cat == "worship":
        return "mosque"
    if cat == "leisure":
        return "park" if sub != "marina" else "sight"
    if cat == "shop":
        return "shop"
    if cat == "railway":
        return "transit"
    if cat == "aeroway":
        return "transit"
    if cat == "amenity":
        if sub == "ferry_terminal":
            return "transit"
        if sub in ("marketplace",):
            return "shop"
        if sub in ("university", "hospital", "townhall", "library"):
            return "civic"
        return "culture"
    return "sight"


def build_places(ferry_lanes):
    raw = json.load(open(os.path.join(OUT, "osm_pois.json"), encoding="utf-8"))
    places = []
    piers = []
    for p in raw:
        lat, lon = p["lat"], p["lon"]
        if not (40.72 < lat < 41.40 and 27.70 < lon < 30.0):
            continue
        cat, sub = p["cat"], p["sub"]
        if cat == "amenity" and sub == "ferry_terminal":
            name = clean(p["name"])
            name = re.sub(r"\s+", " ", name)
            piers.append({"name": name, "lat": lat, "lon": lon})
            continue
        if cat == "railway" and sub == "station":
            continue  # rail stations are already in transit data
        if cat == "aeroway" and sub == "aerodrome" and "heliport" in p["name"].lower():
            continue
        q = {"name": clean(p["name"]), "lat": lat, "lon": lon, "group": group_for(cat, sub), "kind": sub, "src": "osm"}
        if p.get("description"):
            q["desc"] = clean(p["description"])[:280]
        if p.get("opening_hours"):
            q["hours"] = p["opening_hours"]
        if p.get("wikipedia"):
            q["wiki"] = p["wikipedia"].split(":")[-1].replace("_", " ")
        if p.get("heritage"):
            q["heritage"] = True
        places.append(q)

    # Clean/dedupe ferry piers by name + location, skipping terminals outside the city core.
    piers.sort(key=lambda p: (len(p["name"]), p["name"]))
    kept_piers = []
    for p in piers:
        n = re.sub(r"\s*\(.*?\)", "", p["name"])
        n = re.sub(r"\b(İDO|Turyol|Şehir Hatları|Dentur|BUDO|Vapur|Motor|Deniz Otobüsü|İskelesi|Terminali)\b", " ", n, flags=re.I)
        n = clean(n).strip(" -")
        if len(n) < 2 or n.lower() in ("mavimarmara.net", "şehir hatları"):
            continue
        if not any(hav(p["lat"], p["lon"], q["lat"], q["lon"]) < 900 for q in kept_piers):
            kept_piers.append({"name": n, "lat": p["lat"], "lon": p["lon"], "group": "transit", "kind": "ferry_terminal", "src": "osm"})
    print("  piers", len(kept_piers), "places from OSM", len(places), flush=True)
    return places, kept_piers


def main():
    t = time.time()
    print("Building transit...", flush=True)
    lines, ferry_lanes = build_lines()
    places, piers = build_places(ferry_lanes)
    transit = {"lines": lines, "ferryLanes": ferry_lanes, "piers": piers, "updated": "2026-12"}
    with open(os.path.join(OUT, "transit.json"), "w", encoding="utf-8") as f:
        json.dump(transit, f, ensure_ascii=False, separators=(",", ":"))
    print("  lines", len(lines), "lanes", len(ferry_lanes), "transit bytes", os.path.getsize(os.path.join(OUT, "transit.json")), flush=True)

    with open(os.path.join(OUT, "places.json"), "w", encoding="utf-8") as f:
        json.dump({"places": places, "piers": piers}, f, ensure_ascii=False, separators=(",", ":"))

    print("Building bus stops...", flush=True)
    bus = build_bus_stops()
    with gzip.open(os.path.join(OUT, "bus-stops.json.gz"), "wt", encoding="utf-8", compresslevel=6) as f:
        json.dump(bus, f, ensure_ascii=False, separators=(",", ":"))
    print("  bus-stops.json.gz", round(os.path.getsize(os.path.join(OUT, "bus-stops.json.gz")) / 1e6, 2), "MB", flush=True)
    print("Done", round(time.time() - t, 1), "s", flush=True)


if __name__ == "__main__":
    main()
