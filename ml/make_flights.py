"""Makes backend/vayupath/flights.json.gz: which airports a callsign usually flies between.

    git clone --depth 1 https://github.com/vradarserver/standing-data
    python ml/make_flights.py standing-data

The data is Virtual Radar Server's, kept up by volunteers and free of rights (CC0 1.0). Only
routes that pass over India or its neighbours are kept.
"""

import csv
import gzip
import json
import math
import subprocess
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "backend" / "vayupath" / "flights.json.gz"
SOUTH, NORTH, WEST, EAST = 3, 38, 62, 101


def rows(folder: Path):
    for file in sorted(folder.glob("schema-01/*/*.csv")):
        with file.open(encoding="utf-8-sig") as f:
            yield from csv.DictReader(f)


def passes(a: tuple[float, float], b: tuple[float, float]) -> bool:
    """Does the shortest way between two places touch our box?"""
    (p1, l1), (p2, l2) = (tuple(map(math.radians, x)) for x in (a, b))
    cos = math.sin(p1) * math.sin(p2) + math.cos(p1) * math.cos(p2) * math.cos(l2 - l1)
    far = math.acos(max(-1.0, min(1.0, cos)))
    if not 1e-6 < far < math.pi - 1e-6:
        return False
    for i in range(41):
        u, v = (math.sin(k * far) / math.sin(far) for k in (1 - i / 40, i / 40))
        x = u * math.cos(p1) * math.cos(l1) + v * math.cos(p2) * math.cos(l2)
        y = u * math.cos(p1) * math.sin(l1) + v * math.cos(p2) * math.sin(l2)
        z = u * math.sin(p1) + v * math.sin(p2)
        lat, lon = math.degrees(math.atan2(z, math.hypot(x, y))), math.degrees(math.atan2(y, x))
        if SOUTH < lat < NORTH and WEST < lon < EAST:
            return True
    return False


def main() -> None:
    source = Path(sys.argv[1])
    airports = {
        r["Code"]: [
            r["IATA"] or r["Code"],
            r["Location"] or r["Name"],
            round(float(r["Latitude"]), 3),
            round(float(r["Longitude"]), 3),
        ]
        for r in rows(source / "airports")
    }
    known: dict[str, bool] = {}
    routes = {}
    for r in rows(source / "routes"):
        stops = [c for c in r["AirportCodes"].split("-") if c in airports]
        if len(stops) < 2:
            continue
        line = "-".join(stops)
        if line not in known:
            known[line] = any(
                passes(tuple(airports[a][2:]), tuple(airports[b][2:]))
                for a, b in zip(stops, stops[1:], strict=False)
            )
        if known[line]:
            routes[r["Callsign"]] = line
    used = {c for line in routes.values() for c in line.split("-")}
    when = subprocess.run(
        ["git", "-C", source, "log", "-1", "--format=%cs"], capture_output=True, text=True
    ).stdout.strip()
    body = {
        "from": "Virtual Radar Server standing data, CC0 1.0",
        "date": when,
        "airports": {c: airports[c] for c in sorted(used)},
        "routes": dict(sorted(routes.items())),
    }
    text = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
    OUT.write_bytes(gzip.compress(text, 9, mtime=0))
    print(f"{len(routes)} routes, {len(used)} airports, {OUT.stat().st_size / 1000:.0f} kB")


if __name__ == "__main__":
    main()
