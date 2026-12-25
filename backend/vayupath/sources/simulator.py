"""Invented aircraft for development and load tests. Always labelled as simulated."""

import random
import time
from math import atan2, cos, degrees, radians, sin

from vayupath.geo import dead_reckon, distance_m
from vayupath.models import Batch, Fix

CITIES = (
    (28.56, 77.10),
    (19.09, 72.87),
    (13.20, 77.71),
    (17.24, 78.43),
    (22.65, 88.45),
    (12.99, 80.17),
    (23.07, 72.63),
    (10.15, 76.40),
    (26.10, 91.58),
    (26.76, 80.88),
    (34.13, 77.55),
    (15.38, 73.83),
)

# One or more of every shape the map can draw.
TYPES = ("A20N", "B38M", "AT76", "A21N", "B77W", "A320", "C56X", "A359", "EC45", None)


def bearing(a: tuple[float, float], b: tuple[float, float]) -> float:
    p1, p2, dl = radians(a[0]), radians(b[0]), radians(b[1] - a[1])
    y = sin(dl) * cos(p2)
    x = cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl)
    return degrees(atan2(y, x)) % 360


class Simulator:
    name = "Simulator"
    mode = "simulated"
    attribution = "Simulated aircraft, not real flights"
    attribution_url = ""

    def __init__(self, count: int, interval_s: float = 5.0, seed: int = 7) -> None:
        self._rng = random.Random(seed)
        self._interval = interval_s
        self._made = 0
        self._planes = [self._spawn() for _ in range(count)]
        self._last = time.time()
        self._started = False

    def _spawn(self) -> dict:
        i, self._made = self._made, self._made + 1
        a, b = self._rng.sample(CITIES, 2)
        done = self._rng.random()
        lat, lon = a[0] + (b[0] - a[0]) * done, a[1] + (b[1] - a[1]) * done
        climbing, descending = done < 0.15, done > 0.85
        alt = 10500 + self._rng.randrange(-4, 4) * 300
        if climbing:
            alt *= 0.15 + done / 0.18
        if descending:
            alt *= 0.15 + (1 - done) / 0.18
        return {
            "hex": f"{0xF00000 + i:06x}",
            "n": i,
            "to": b,
            "lat": lat,
            "lon": lon,
            "alt": alt,
            "speed": self._rng.uniform(200, 250),
            "track": bearing((lat, lon), b),
            "vrate": 8.0 if climbing else -6.0 if descending else 0.0,
            "turn": 0.0,
        }

    def delay_s(self) -> float:
        return self._interval

    async def next_batch(self) -> Batch:
        now = time.time()
        dt, self._last = min(now - self._last, 60.0), now
        fixes = []
        for i, p in enumerate(self._planes):
            if self._rng.random() < 0.05:
                p["turn"] = self._rng.choice((-1.0, 0.0, 0.0, 1.0))
            want = bearing((p["lat"], p["lon"]), p["to"])
            p["track"] = (p["track"] + p["turn"] * dt) % 360
            if p["turn"] == 0:
                p["track"] = p["track"] + max(-3, min(3, (want - p["track"] + 540) % 360 - 180))
                p["track"] %= 360
            p["lat"], p["lon"], p["alt"] = dead_reckon(
                p["lat"], p["lon"], p["alt"], p["speed"], p["track"], p["vrate"], dt
            )
            if p["alt"] > 10500:
                p["vrate"] = min(0.0, p["vrate"])
            if p["alt"] < 600 or distance_m(p["lat"], p["lon"], *p["to"]) < 15_000:
                p = self._planes[i] = self._spawn()
            # Each aircraft is heard about once every six batches, like a real sweep.
            if self._rng.random() < 1 / 6 or not self._started:
                fixes.append(
                    Fix(
                        hex=p["hex"],
                        t=now,
                        seen=now,
                        lat=p["lat"],
                        lon=p["lon"],
                        callsign=f"SIM{p['n']:03d}",
                        type=TYPES[p["n"] % len(TYPES)],
                        alt=p["alt"],
                        alt_src="geo",
                        speed=p["speed"],
                        track=p["track"],
                        vrate=p["vrate"],
                        turn=p["turn"],
                        nic=8,
                    )
                )
        self._started = True
        return Batch(t=now, fixes=fixes)

    async def close(self) -> None:
        return None
