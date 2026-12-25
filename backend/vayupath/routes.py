"""A day of flight paths, simplified so a browser can draw thousands of them at once.

Two sets: the last 24 hours of our own log, and one full sample day from the adsb.lol
archive (data/routes-sample.json.gz, made by ml/make_routes.py).

Points are whole numbers to keep the reply small: longitude and latitude in thousandths of a
degree, height in hundreds of metres.
"""

import threading
import time
from collections.abc import Iterable, Sequence
from math import cos, radians
from pathlib import Path

from vayupath import history
from vayupath.geo import distance_m

GAP_S = 480.0  # Longer silence than this is a break in the path, not a straight line
MAX_SPEED_MS = 600.0
TOLERANCE_DEG = 0.015  # About 1.6 km, too small to see when all of India is in view
TOLERANCE_ALT = 400.0
FRESH_S = 600.0

Point = tuple[float, float, float, float]  # t, lon, lat, alt


def simplify(points: Sequence[Point]) -> list[Point]:
    """Drop points that lie close to the line between their neighbours (Douglas-Peucker)."""
    if len(points) < 3:
        return list(points)
    keep = {0, len(points) - 1}
    todo = [(0, len(points) - 1)]
    while todo:
        a, b = todo.pop()
        _, x0, y0, z0 = points[a]
        _, x1, y1, z1 = points[b]
        k = cos(radians(y0))
        dx, dy = (x1 - x0) * k, y1 - y0
        length = dx * dx + dy * dy
        worst, at = 1.0, -1
        for i in range(a + 1, b):
            _, x, y, z = points[i]
            px, py = (x - x0) * k, y - y0
            s = min(1.0, max(0.0, (px * dx + py * dy) / length)) if length else 0.0
            off = ((px - s * dx) ** 2 + (py - s * dy) ** 2) ** 0.5 / TOLERANCE_DEG
            off = max(off, abs(z - (z0 + (z1 - z0) * s)) / TOLERANCE_ALT)
            if off > worst:
                worst, at = off, i
        if at > 0:
            keep.add(at)
            todo += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def pieces(points: Iterable[Point]) -> list[list[Point]]:
    """Split where the aircraft went silent or the position jumped."""
    out: list[list[Point]] = []
    for p in points:
        if out:
            last = out[-1][-1]
            dt = p[0] - last[0]
            if dt <= 0:
                continue
            far = distance_m(last[2], last[1], p[2], p[1])
            if dt <= GAP_S and far / max(dt, 1.0) <= MAX_SPEED_MS:
                out[-1].append(p)
                continue
        out.append([p])
    return [piece for piece in out if len(piece) > 1]


def pack(planes: Iterable[Iterable[Point]]) -> dict:
    """paths: one flat list per piece, [lon, lat, alt, lon, lat, alt, ...]"""
    paths, aircraft = [], 0
    for points in planes:
        found = [simplify(piece) for piece in pieces(points)]
        aircraft += bool(found)
        for piece in found:
            flat: list[int] = []
            for _, lon, lat, alt in piece:
                flat += (round(lon * 1000), round(lat * 1000), round(alt / 100))
            paths.append(flat)
    return {"aircraft": aircraft, "paths": paths}


class Routes:
    """Builds the last day at most once every ten minutes, however many people ask."""

    def __init__(self, log_dir: Path) -> None:
        self.log_dir = log_dir
        self._lock = threading.Lock()
        self._made = float("-inf")
        self._body: dict = {}

    def last_day(self, now: float) -> dict:
        with self._lock:
            if time.monotonic() - self._made > FRESH_S:
                self._body = self._build(now)
                self._made = time.monotonic()
            return self._body

    def _build(self, now: float) -> dict:
        hours = history.hours(self.log_dir, now)
        planes: dict[str, list[Point]] = {}
        for hour in hours:
            log = history.load_hour(self.log_dir, hour, now)
            for hex_, plane in (log or {"aircraft": {}})["aircraft"].items():
                planes.setdefault(hex_, []).extend(
                    (f[0], f[1], f[2], f[3] or 0.0) for f in plane["fixes"] if not f[7]
                )
        return {"hours": len(hours), "to": now, **pack(planes.values())}
