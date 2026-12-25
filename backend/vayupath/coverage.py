"""Shows where we do and do not hear aircraft, on a 1-degree grid.

For each square we count the clock hours in which we checked it, and how many different
aircraft we heard there in each of those hours.
"""

from collections import defaultdict
from functools import lru_cache
from math import ceil, floor

from vayupath.geo import LAT_MAX, LAT_MIN, LON_MAX, LON_MIN, distance_m
from vayupath.models import Batch

Cell = tuple[int, int]
CELLS: tuple[Cell, ...] = tuple(
    (la, lo)
    for la in range(floor(LAT_MIN), ceil(LAT_MAX))
    for lo in range(floor(LON_MIN), ceil(LON_MAX))
)


@lru_cache(maxsize=64)
def cells_in(area: tuple[float, float, float] | None) -> tuple[Cell, ...]:
    if area is None:
        return CELLS
    lat, lon, radius = area
    return tuple(c for c in CELLS if distance_m(lat, lon, c[0] + 0.5, c[1] + 0.5) <= radius)


class Coverage:
    def __init__(self) -> None:
        self._hour = -1
        self._checked_now: set[Cell] = set()
        self._heard_now: dict[Cell, set[str]] = defaultdict(set)
        self._checked: dict[Cell, int] = defaultdict(int)
        self._heard: dict[Cell, int] = defaultdict(int)

    def _close_hour(self) -> None:
        for c in self._checked_now:
            self._checked[c] += 1
        for c, who in self._heard_now.items():
            self._heard[c] += len(who)
        self._checked_now.clear()
        self._heard_now.clear()

    def add(self, batch: Batch) -> None:
        hour = int(batch.t // 3600)
        if hour != self._hour:
            self._close_hour()
            self._hour = hour
        self._checked_now.update(cells_in(batch.area))
        for f in batch.fixes:
            self._heard_now[(floor(f.lat), floor(f.lon))].add(f.hex)

    def summary(self) -> dict:
        cells = []
        for c in CELLS:
            hours = self._checked[c] + (c in self._checked_now)
            if not hours:
                continue
            heard = self._heard[c] + len(self._heard_now.get(c, ()))
            cells.append([c[0], c[1], hours, round(heard / hours, 2)])
        return {
            "columns": ["lat", "lon", "hours_checked", "aircraft_per_hour"],
            "cells": cells,
            "hours": max((c[2] for c in cells), default=0),
        }
