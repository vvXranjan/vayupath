"""How much time landing aircraft lose near an airport.

Nobody gives us timetables for free, so we cannot say who is late. But we can measure how long
each aircraft takes for the last 75 km, and compare it with the time quick ones need. Aviation
authorities measure waiting before landing in much the same way.

The quick time depends on how far the aircraft must turn to line up with the runway. It is the
20th percentile of 5,134 landings on five days (2 to 14 December 2026, adsb.lol archive).
"""

from collections import defaultdict, deque
from dataclasses import dataclass
from itertools import pairwise
from math import atan2, cos, degrees, hypot, radians
from statistics import median

from vayupath.models import Fix

# Latitude, longitude, height above the sea in metres
AIRPORTS: dict[str, tuple[float, float, float]] = {
    "DEL": (28.56, 77.10, 237), "BOM": (19.09, 72.87, 11), "BLR": (13.20, 77.71, 915),
    "HYD": (17.24, 78.43, 617), "MAA": (12.99, 80.17, 16), "CCU": (22.65, 88.45, 5),
    "AMD": (23.07, 72.63, 58), "COK": (10.15, 76.40, 9), "PNQ": (18.58, 73.92, 592),
    "GOI": (15.38, 73.83, 56), "GOX": (15.74, 73.86, 170), "GAU": (26.10, 91.58, 49),
    "LKO": (26.76, 80.88, 123), "JAI": (26.82, 75.81, 385), "PAT": (25.59, 85.09, 52),
    "BBI": (20.24, 85.82, 42), "TRV": (8.48, 76.92, 5), "NMI": (18.992, 73.062, 8),
}  # fmt: skip
OUTER_KM, INNER_KM = 75.0, 12.0
LOW_M = 1000.0
# Degrees to turn, and the quick time in minutes from 75 km to 12 km
QUICK = ((0, 8.5), (15, 8.5), (45, 9.3), (75, 10.3), (105, 11.7), (135, 12.3), (180, 13.2))
WINDOW_S = 3600.0
ENOUGH = 4
LONGEST_S = 2 * 3600.0
SILENCE_S = 300.0  # After this we do not know what it did in between
AGAIN_S = 1800.0  # An aircraft that goes around lands once


@dataclass
class Entry:
    t: float
    bearing: float  # The way to the airport, seen from where it came in


def quick_minutes(turn: float) -> float:
    turn = min(180.0, max(0.0, turn))
    for (a, x), (b, y) in pairwise(QUICK):
        if turn <= b:
            return x + (y - x) * (turn - a) / (b - a)
    return QUICK[-1][1]


def _seen_from(code: str, fix: Fix) -> tuple[float, float]:
    """Distance in km, and the direction to the airport."""
    lat, lon, _ = AIRPORTS[code]
    east = (lon - fix.lon) * 111.2 * cos(radians(lat))
    north = (lat - fix.lat) * 111.2
    return hypot(east, north), degrees(atan2(east, north)) % 360


class Delays:
    def __init__(self) -> None:
        self._last: dict[str, Fix] = {}
        self._entered: dict[str, dict[str, Entry]] = defaultdict(dict)
        self._landed: dict[str, float] = {}
        # For each airport: when it landed, and the minutes it lost
        self.lost: dict[str, deque[tuple[float, float]]] = {
            code: deque(maxlen=200) for code in AIRPORTS
        }

    def add(self, fix: Fix) -> None:
        old = self._last.get(fix.hex)
        if old and fix.t <= old.t:
            return
        self._last[fix.hex] = fix
        if old is None or fix.ground or fix.t - old.t > SILENCE_S:
            self._entered.pop(fix.hex, None)
            return
        inside = self._entered[fix.hex]
        for code, (lat, lon, up) in AIRPORTS.items():
            if abs(fix.lat - lat) > 0.75 or abs(fix.lon - lon) > 0.85:
                inside.pop(code, None)
                continue
            km, bearing = _seen_from(code, fix)
            if km > OUTER_KM:
                inside.pop(code, None)
                continue
            before, _ = _seen_from(code, old)
            if before > OUTER_KM:
                part = (before - OUTER_KM) / (before - km)
                inside[code] = Entry(old.t + part * (fix.t - old.t), bearing)
                continue
            entry = inside.get(code)
            if entry and km <= INNER_KM and (fix.alt or 1e9) - up < LOW_M:
                if (fix.vrate or 0) < -1 and fix.track is not None and (fix.speed or 0) > 40:
                    self._land(code, fix, entry, km)
                    inside.clear()
                    break
        if not inside:
            del self._entered[fix.hex]

    def _land(self, code: str, fix: Fix, entry: Entry, km: float) -> None:
        passed = fix.t - (INNER_KM - km) * 1000 / fix.speed
        took = passed - entry.t
        if not 0 < took < LONGEST_S or fix.t - self._landed.get(fix.hex, -1e18) < AGAIN_S:
            return
        self._landed[fix.hex] = fix.t
        turn = abs((fix.track - entry.bearing + 540) % 360 - 180)
        self.lost[code].append((fix.t, took / 60 - quick_minutes(turn)))

    def prune(self, now: float) -> None:
        for hex_ in [h for h, f in self._last.items() if now - f.t > LONGEST_S]:
            del self._last[hex_]
            self._entered.pop(hex_, None)
        self._landed = {h: t for h, t in self._landed.items() if now - t < AGAIN_S}

    def summary(self, now: float) -> dict[str, dict]:
        """Airports where enough aircraft landed in the last hour."""
        out = {}
        for code, rows in self.lost.items():
            recent = [m for t, m in rows if 0 <= now - t < WINDOW_S]
            if len(recent) >= ENOUGH:
                out[code] = {"minutes": round(max(0.0, median(recent)), 1), "landings": len(recent)}
        return out
