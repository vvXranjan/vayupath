"""Measures how wrong dead reckoning is, sizes the ring, and checks that the ring is honest.

When a new position arrives, we predict forward from an older one and compare.

1. Check: would the ring we were showing have contained the real position? This runs
   before the new error is learned, so the ring is always tested on data it has not seen.
2. Learn: add the error to its group. The ring is the 90th percentile of that group.

Groups matter. In the first real data, 90% of level flights were within 1.4 km after two
minutes, but aircraft near airports were up to 9 km off. One ring for all would mislead.
"""

from collections import defaultdict, deque
from collections.abc import Iterable
from itertools import pairwise
from typing import Literal

from vayupath.clock import ClockFixer
from vayupath.forecast import Forecaster, Path, follow
from vayupath.geo import dead_reckon, distance_m
from vayupath.models import Batch, Fix

Situation = Literal["cruise", "changing", "busy"]
SITUATIONS: tuple[Situation, ...] = ("cruise", "changing", "busy")
Rings = dict[str, list[tuple[int, float]]]

LOW_M = 4500.0
TURN_DEG_S = 0.3
CLIMB_MS = 2.5

GOAL = 0.9
STEP_S = 30
FIRST = 8  # Holds predictions 2 to 15 s ahead
AGES = (FIRST, *range(STEP_S, 301, STEP_S))  # Age 30 holds 15 to 45 s ahead, and so on
MIN_SAMPLES = 30
# The browser stops guessing here and holds the aircraft in place. Same value in motion.ts.
MAX_GUESS_S = 120
# Until errors are measured, assume this share of the distance flown. Same value in motion.ts.
ASSUMED_ERROR = 0.15
RELEARN_S = 60.0
# Faster than any airliner. Such a jump is a bad position, not a prediction error.
MAX_SPEED_MS = 600.0


def situation(fix: Fix) -> Situation:
    """What the aircraft was doing at its last report. Uses only what is known at that time."""
    if fix.alt is None or fix.alt < LOW_M or abs(fix.turn or 0) > TURN_DEG_S:
        return "busy"
    return "changing" if abs(fix.vrate or 0) > CLIMB_MS else "cruise"


def percentile(sorted_values: list[float], q: float) -> float:
    pos = (len(sorted_values) - 1) * min(1.0, q)
    lo = int(pos)
    hi = min(lo + 1, len(sorted_values) - 1)
    return sorted_values[lo] + (sorted_values[hi] - sorted_values[lo]) * (pos - lo)


def ring(rings: Rings, group: str, age: float, speed: float | None) -> tuple[float, bool]:
    """Ring size in metres, and whether it is measured. Same maths as errorRadius in motion.ts."""
    speed = speed or 0.0
    guessed = min(max(age, 0.0), MAX_GUESS_S)
    # After we stop guessing, the aircraft flies on while our marker stands still.
    drift = speed * max(0.0, age - MAX_GUESS_S)
    points = rings.get(group) or rings.get("all") or []
    if not points:
        return speed * guessed * ASSUMED_ERROR + drift, False
    if guessed <= points[0][0]:
        return points[0][1] + drift, True
    for (a0, m0), (a1, m1) in pairwise(points):
        if guessed <= a1:
            return m0 + (m1 - m0) * (guessed - a0) / (a1 - a0) + drift, True
    return points[-1][1] * guessed / points[-1][0] + drift, True


def age_bin(dt: float) -> int | None:
    if dt < STEP_S / 2:
        return FIRST if dt >= 2 else None
    b = round(dt / STEP_S) * STEP_S
    return b if b in AGES else None


class Tally:
    """How many checked positions were inside the ring."""

    def __init__(self) -> None:
        self.n = self.held = 0

    def add(self, held: bool) -> None:
        self.n += 1
        self.held += held

    def row(self) -> dict:
        return {"n": self.n, "held": round(self.held / self.n, 3) if self.n else None}


class Accuracy:
    def __init__(self, keep: int = 5000) -> None:
        self._past: dict[str, deque[tuple[Fix, Path | None]]] = {}
        # The same guesses made both ways: (simple error, model error) in metres
        self._pairs: dict[tuple[str, int], deque[tuple[float, float]]] = defaultdict(
            lambda: deque(maxlen=keep)
        )
        self._model_total: Tally = Tally()
        self._model_by_group: dict[str, Tally] = defaultdict(Tally)
        self._model_checked: set[str] = set()
        self._across: dict[tuple[str, int], deque[float]] = defaultdict(lambda: deque(maxlen=keep))
        self._up: dict[int, deque[float]] = defaultdict(lambda: deque(maxlen=keep))
        self.jumps = 0
        self._latest = 0.0
        self._learned_at = float("-inf")
        self.rings: Rings = {}
        self._total, self._one_ring = Tally(), Tally()
        self._by_group: dict[str, Tally] = defaultdict(Tally)
        self._by_age: dict[int, Tally] = defaultdict(Tally)
        self._one_by_group: dict[str, Tally] = defaultdict(Tally)
        self._checked: set[str] = set()

    def add(self, fix: Fix, path: Path | None = None) -> None:
        self._latest = max(self._latest, fix.t)
        if self._latest - self._learned_at >= RELEARN_S:
            self.learn()
        past = self._past.setdefault(fix.hex, deque())
        while past and fix.t - past[0][0].t > AGES[-1] + STEP_S / 2:
            past.popleft()
        if past:
            last = past[-1][0]
            dt = fix.t - last.t
            if dt < 0.5:  # The same position, heard again through an overlapping circle
                return
            if dt >= 1 and distance_m(last.lat, last.lon, fix.lat, fix.lon) / dt > MAX_SPEED_MS:
                self.jumps += 1
                past.clear()
        if not fix.ground and fix.speed is not None and fix.track is not None:
            self._score(fix, past)
        past.append((fix, path))

    def learn(self) -> None:
        """Resize the rings from everything measured so far."""
        self._learned_at = self._latest
        self.rings = {}
        for group in ("all", *SITUATIONS):
            points = []
            biggest = 0.0
            for a in AGES:
                errors = self._across.get((group, a))
                if not errors or len(errors) < MIN_SAMPLES:
                    continue
                n = len(errors)
                # The (n + 1) / n step allows for the next aircraft being one we have not seen.
                metres = percentile(sorted(errors), GOAL * (n + 1) / n)
                # An older guess is never shown as more certain than a newer one.
                biggest = max(biggest, metres)
                points.append((a, round(biggest)))
            if points:
                self.rings[group] = points

    def _score(self, fix: Fix, past: deque[tuple[Fix, Path | None]]) -> None:
        best: dict[int, Fix] = {}
        paths: dict[int, Path | None] = {}
        for old, path in past:
            if old.ground or old.speed is None or old.track is None:
                continue
            dt = fix.t - old.t
            a = age_bin(dt)
            if a is not None and (a not in best or abs(dt - a) < abs(fix.t - best[a].t - a)):
                best[a], paths[a] = old, path
        for a, old in best.items():
            dt = fix.t - old.t
            lat, lon, alt = dead_reckon(
                old.lat, old.lon, old.alt, old.speed, old.track, old.vrate, dt
            )
            error = distance_m(lat, lon, fix.lat, fix.lon)
            group = situation(old)
            if dt <= MAX_GUESS_S:
                self._check(fix.hex, group, a, dt, old.speed, error)
                if path := paths[a]:
                    lat, lon, size = follow(old, path, dt)
                    corrected = distance_m(lat, lon, fix.lat, fix.lon)
                    self._pairs[(group, a)].append((error, corrected))
                    self._pairs[("all", a)].append((error, corrected))
                    self._model_total.add(corrected <= size)
                    self._model_by_group[group].add(corrected <= size)
                    self._model_checked.add(fix.hex)
            self._across[(group, a)].append(error)
            self._across[("all", a)].append(error)
            if alt is not None and fix.alt is not None and old.alt_src == fix.alt_src:
                self._up[a].append(abs(alt - fix.alt))

    def _check(self, who: str, group: str, a: int, dt: float, speed: float, error: float) -> None:
        size, measured = ring(self.rings, group, dt, speed)
        if not measured:
            return
        held = error <= size
        self._total.add(held)
        self._by_group[group].add(held)
        self._by_age[a].add(held)
        self._checked.add(who)
        # For comparison: one ring size for every aircraft.
        one = error <= ring({"all": self.rings["all"]}, "all", dt, speed)[0]
        self._one_ring.add(one)
        self._one_by_group[group].add(one)

    def prune(self) -> None:
        """Forget aircraft that have not been heard for a while."""
        limit = self._latest - AGES[-1] - STEP_S
        for h in [h for h, p in self._past.items() if not p or p[-1][0].t < limit]:
            del self._past[h]

    def check(self) -> dict:
        """The short version, sent to every viewer. Covers the method that is on screen."""
        if self._model_total.n:
            return {
                "goal": GOAL,
                "method": "model",
                **self._model_total.row(),
                "aircraft": len(self._model_checked),
                "groups": {
                    g: self._model_by_group[g].row()
                    for g in SITUATIONS
                    if g in self._model_by_group
                },
                "gain": self.compare("all", 60),
            }
        return {
            "method": "simple",
            "goal": GOAL,
            **self._total.row(),
            "aircraft": len(self._checked),
            "groups": {g: self._by_group[g].row() for g in SITUATIONS if g in self._by_group},
        }

    def compare(self, group: str, a: int) -> dict | None:
        """Typical and 90th percentile error of both methods on exactly the same guesses."""
        pairs = self._pairs.get((group, a))
        if not pairs or len(pairs) < MIN_SAMPLES:
            return None
        simple, model = (sorted(v) for v in zip(*pairs, strict=True))
        return {"ahead_s": a, "n": len(pairs)} | {
            f"{name}_{q}": round(percentile(v, int(q[1:]) / 100))
            for name, v in (("simple", simple), ("model", model))
            for q in ("p50", "p90")
        }

    def live(self) -> dict:
        return {"rings": self.rings, "check": self.check()}

    def summary(self) -> dict:
        def rows(group: str) -> list[dict]:
            out = []
            for a in AGES:
                across = sorted(self._across.get((group, a), ()))
                if not across:
                    continue
                row = {
                    "ahead_s": a,
                    "n": len(across),
                    "enough": len(across) >= MIN_SAMPLES,
                    "p50_m": round(percentile(across, 0.5)),
                    "p90_m": round(percentile(across, 0.9)),
                }
                up = sorted(self._up.get(a, ())) if group == "all" else []
                if up:
                    row["up_p50_m"] = round(percentile(up, 0.5))
                    row["up_p90_m"] = round(percentile(up, 0.9))
                out.append(row)
            return out

        return {
            "method": "dead reckoning",
            "rows": rows("all"),
            "groups": {g: rows(g) for g in SITUATIONS},
            "check": self.check()
            | {
                "simple": self._total.row()
                | {"groups": {g: t.row() for g, t in self._by_group.items()}},
                "ages": [{"ahead_s": a} | self._by_age[a].row() for a in sorted(self._by_age)],
                "one_ring_for_all": self._one_ring.row()
                | {"groups": {g: t.row() for g, t in self._one_by_group.items()}},
            },
            "model": {
                g: [row for a in AGES if (row := self.compare(g, a))] for g in ("all", *SITUATIONS)
            },
            "jumps_excluded": self.jumps,
        }


def measure(batches: Iterable[Batch], forecaster: Forecaster | None = None) -> Accuracy:
    """Run saved batches through the same steps as the live app."""
    accuracy, clock = Accuracy(), ClockFixer()
    for batch in batches:
        fixes = sorted(clock.fix(batch).fixes, key=lambda f: f.t)
        paths = forecaster.paths(fixes) if forecaster else {}
        for f in fixes:
            accuracy.add(f, paths.get(f.hex))
    accuracy.learn()
    return accuracy
