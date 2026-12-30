#!/usr/bin/env python3
"""Build the offline İETT bus routing dataset from the GTFS feed.

Input:  data-src/gtfs/{routes,trips,stop_times,stops}.txt (made by scripts/prepare_gtfs.mjs)
Output: app/src/main/assets/data/bus-network.json.gz

Data shape (compact arrays):
  stops:    [[name, lat, lon, direction_text], ...]
  routes:   [[code, long_name], ...]
  patterns: [[route_index, headsign, direction_id, [stop_index...], [offset_seconds...],
              [weekday_trip_starts...], [saturday_trip_starts...], [sunday_trip_starts...]], ...]

Each pattern is one ordered stop list for one route direction. Trip starts are seconds after
midnight at the first stop. Stop offsets come from the average of all trips on the pattern
(times between timepoints are interpolated by distance).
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
SRC = os.path.join(ROOT, "data-src", "gtfs")
OUT = os.path.join(ROOT, "app", "src", "main", "assets", "data", "bus-network.json.gz")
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


def parse_time(s):
    s = (s or "").strip()
    if not s:
        return None
    try:
        h, m, sec = s.split(":")
        return int(h) * 3600 + int(m) * 60 + int(sec)
    except Exception:
        return None


def stop_direction(desc):
    d = clean(desc)
    m = re.search(r"direction\s*:\s*(.+)", d, flags=re.I)
    if m:
        return clean(m.group(1))[:60]
    d = re.sub(r"^direction\s*:?\s*", "", d, flags=re.I)
    return d[:60]


def main():
    t0 = time.time()
    # --- stops ---
    stops = {}
    with open(os.path.join(SRC, "stops.txt"), encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if (row.get("location_type") or "0") not in ("0", ""):
                continue
            try:
                lat, lon = float(row["stop_lat"]), float(row["stop_lon"])
            except Exception:
                continue
            name = clean(row.get("stop_name"))
            if not name:
                continue
            stops[row["stop_id"]] = (name, round(lat, 6), round(lon, 6), stop_direction(row.get("stop_desc")))

    # --- routes ---
    routes = {}
    with open(os.path.join(SRC, "routes.txt"), encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            code = clean(row.get("route_short_name")) or clean(row.get("route_long_name"))
            if not code:
                continue
            routes[row["route_id"]] = {
                "code": code[:24],
                "name": clean(row.get("route_long_name"))[:90],
                "desc": clean(row.get("route_desc")),
            }

    # --- trips ---
    trips = {}
    with open(os.path.join(SRC, "trips.txt"), encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            rt = routes.get(row.get("route_id"))
            if not rt:
                continue
            trips[row["trip_id"]] = (
                rt["code"], clean(row.get("trip_headsign")), clean(row.get("direction_id")),
                clean(row.get("service_id")), rt["name"],
            )
    print("  stops", len(stops), "routes", len(routes), "trips", len(trips), flush=True)

    # --- stop times per trip ---
    seq = defaultdict(list)
    with open(os.path.join(SRC, "stop_times.txt"), encoding="utf-8-sig", newline="") as f:
        r = csv.reader(f)
        header = next(r)
        ti, si = header.index("trip_id"), header.index("stop_id")
        ai = header.index("arrival_time")
        di = header.index("departure_time")
        qi = header.index("stop_sequence")
        for row in r:
            tid = row[ti]
            if tid not in trips:
                continue
            seq[tid].append((int(row[qi]), row[si], row[ai], row[di]))
    print("  loaded stop times for", len(seq), "trips in", round(time.time() - t0, 1), "s", flush=True)

    # --- build patterns ---
    pats = {}
    skipped = 0
    no_time = 0
    for tid, rows in seq.items():
        if len(rows) < 2:
            skipped += 1
            continue
        rows.sort(key=lambda x: x[0])
        code, headsign, direction, service, long_name = trips[tid]
        ids = [x[1] for x in rows]
        if any(sid not in stops for sid in ids):
            skipped += 1
            continue
        known = []
        for i, x in enumerate(rows):
            t = parse_time(x[3]) or parse_time(x[2])
            if t is not None:
                known.append((i, t))
        if not known:
            no_time += 1
            continue
        # Cumulative distance along the stop list.
        cum = [0.0]
        for i in range(1, len(rows)):
            a, b = stops[ids[i - 1]], stops[ids[i]]
            cum.append(cum[-1] + hav(a[1], a[2], b[1], b[2]) * 1.18)
        k0, t_first = known[0]
        k1, t_last = known[-1]
        if k1 == k0:
            span_t = 0.0
            span_d = 0.0
        else:
            span_t = float(t_last - t_first)
            span_d = cum[k1] - cum[k0]
        speed = (span_d / span_t) if (span_t > 0 and span_d > 0) else 6.5
        speed = max(2.5, min(16.0, speed))
        times = [None] * len(rows)
        for i, t in known:
            times[i] = float(t)
        # Extrapolate before the first known time and after the last known time.
        for i in range(k0 - 1, -1, -1):
            times[i] = times[i + 1] - (cum[i + 1] - cum[i]) / speed
        for i in range(k1 + 1, len(rows)):
            times[i] = times[i - 1] + (cum[i] - cum[i - 1]) / speed
        # Interpolate between known timepoints by distance (or by index when distance is flat).
        for a in range(len(known) - 1):
            ia, ta = known[a]
            ib, tb = known[a + 1]
            if ib - ia <= 1:
                continue
            dd = cum[ib] - cum[ia]
            for j in range(ia + 1, ib):
                frac = ((cum[j] - cum[ia]) / dd) if dd > 0 else ((j - ia) / (ib - ia))
                times[j] = ta + (tb - ta) * frac
        start_t = int(round(times[0]))
        offs = [max(0, int(round(times[i] - times[0]))) for i in range(len(rows))]
        for i in range(1, len(offs)):
            if offs[i] < offs[i - 1]:
                offs[i] = offs[i - 1]
        key = (code, headsign, direction, tuple(ids))
        p = pats.get(key)
        if p is None:
            p = {
                "long": long_name,
                "n": 0,
                "sum": [0] * len(ids),
                "wd": [],
                "sat": [],
                "sun": [],
            }
            pats[key] = p
        p["n"] += 1
        if len(long_name) > len(p["long"]):
            p["long"] = long_name
        for i, v in enumerate(offs):
            p["sum"][i] += v
        if service == "0":
            p["wd"].append(start_t)
        elif service == "6":
            p["sat"].append(start_t)
        else:
            p["sun"].append(start_t)
    print("  patterns", len(pats), "trips skipped", skipped, "no-time trips", no_time, flush=True)

    # --- compact output ---
    used_stops = set()
    used_routes = {}
    for (code, headsign, direction, ids) in pats:
        used_stops.update(ids)
        if code not in used_routes:
            used_routes[code] = ""
    route_codes = sorted(used_routes, key=natural_key)
    route_idx = {c: i for i, c in enumerate(route_codes)}
    stop_ids = sorted(used_stops)
    stop_idx = {sid: i for i, sid in enumerate(stop_ids)}

    route_names = {c: "" for c in used_routes}
    for (code, headsign, direction, ids), p in pats.items():
        if len(p["long"]) > len(route_names[code]):
            route_names[code] = p["long"]

    patterns = []
    for (code, headsign, direction, ids), p in pats.items():
        n = p["n"]
        offs = [int(round(v / n)) for v in p["sum"]]
        for i in range(1, len(offs)):
            if offs[i] < offs[i - 1]:
                offs[i] = offs[i - 1]
        hs = headsign or stops[ids[-1]][0]
        d = 1 if str(direction).strip() == "1" else 0
        wd, sat, sun = (sorted(set(p[k])) for k in ("wd", "sat", "sun"))
        patterns.append([
            route_idx[code], hs[:70], d,
            [stop_idx[sid] for sid in ids],
            offs, wd, sat, sun,
        ])
    patterns.sort(key=lambda x: (x[0], x[2], x[1], len(x[3])))

    out = {
        "updated": "2026-03",
        "source": "İETT GTFS via İBB Open Data",
        "stops": [[stops[sid][0], stops[sid][1], stops[sid][2], stops[sid][3]] for sid in stop_ids],
        "routes": [[c, route_names[c]] for c in route_codes],
        "patterns": patterns,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with gzip.open(OUT, "wt", encoding="utf-8", compresslevel=6) as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("  bus stops used", len(stop_ids), "bus routes", len(route_codes), flush=True)
    print("  patterns with weekday trips", sum(1 for p in patterns if p[5]), flush=True)
    print("  wrote", OUT, round(os.path.getsize(OUT) / 1e6, 2), "MB in", round(time.time() - t0, 1), "s", flush=True)


if __name__ == "__main__":
    main()
