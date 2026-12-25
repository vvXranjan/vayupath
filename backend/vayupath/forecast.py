"""Turns each new report into a corrected path for the next two minutes."""

from collections import deque

import numpy as np

from vayupath.geo import move
from vayupath.model import Model, make_features
from vayupath.models import Fix

AGES = (15, 30, 60, 90, 120)
NOW = ("lat", "lon", "alt", "speed", "track", "vrate", "roll")
BEFORE = ("alt", "speed", "track", "vrate")
# Each point: age in seconds, metres to shift along the track, metres to the right, ring metres
Path = list[tuple[int, int, int, int]]


def _column(fixes: list[Fix | None], name: str) -> np.ndarray:
    values = [getattr(f, name) if f else None for f in fixes]
    return np.array([np.nan if v is None else v for v in values], dtype=np.float64)


class Forecaster:
    def __init__(self, model: Model) -> None:
        self.model = model
        self._past: dict[str, deque[Fix]] = {}

    def paths(self, fixes: list[Fix]) -> dict[str, Path]:
        """Paths by aircraft address. Aircraft too slow or without speed and track get none."""
        ready, before = [], []
        for f in fixes:
            past = self._past.setdefault(f.hex, deque(maxlen=8))
            while past and f.t - past[0].t > 120:
                past.popleft()
            if not f.ground and f.track is not None and (f.speed or 0) > 25:
                old = [p for p in past if f.t - p.t >= 30]
                ready.append(f)
                before.append(min(old, key=lambda p: abs(f.t - p.t - 60)) if old else None)
            if not f.ground:
                past.append(f)
        if len(self._past) > 3000:
            newest = max(f.t for f in fixes) if fixes else 0
            self._past = {h: p for h, p in self._past.items() if p and newest - p[-1].t < 600}
        if not ready:
            return {}
        k = len(AGES)
        now = {n: np.repeat(_column(ready, n), k) for n in NOW}
        old = {n: np.repeat(_column(before, n), k) for n in BEFORE}
        gaps = [np.nan if b is None else f.t - b.t for f, b in zip(ready, before, strict=True)]
        old["age"] = np.repeat(np.array(gaps, dtype=np.float64), k)
        ahead = np.tile(np.array(AGES, dtype=np.float64), len(ready))
        along, cross, ring = self.model.predict(
            make_features(now, old, ahead), now["speed"] * ahead
        )
        ring = np.maximum.accumulate(ring.reshape(-1, k), axis=1).ravel()
        points = np.rint(np.column_stack([ahead, along, cross, ring])).astype(int).tolist()
        return {f.hex: [tuple(p) for p in points[i * k : (i + 1) * k]] for i, f in enumerate(ready)}


def follow(fix: Fix, path: Path, dt: float) -> tuple[float, float, float]:
    """Position and ring size dt seconds after the report. Same maths as motion.ts."""
    a0, x0, y0, r0 = 0, 0, 0, path[0][3]
    along, cross, ring = path[-1][1], path[-1][2], path[-1][3]
    for a1, x1, y1, r1 in path:
        if dt <= a1:
            k = (dt - a0) / (a1 - a0)
            along, cross, ring = x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, r0 + (r1 - r0) * k
            break
        a0, x0, y0, r0 = a1, x1, y1, r1
    lat, lon = move(fix.lat, fix.lon, fix.track or 0, (fix.speed or 0) * dt + along)
    lat, lon = move(lat, lon, (fix.track or 0) + 90, cross)
    return lat, lon, ring
