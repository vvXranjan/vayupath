"""Finds and corrects replies whose positions are older than they claim.

Some adsb.lol replies say they are current but carry positions from 6 to 12 seconds
earlier. One aircraft off its path means nothing. When every aircraft in a reply is behind
its path by the same number of seconds, the reply's clock is wrong, and that number is
the error.
"""

from math import cos, radians, sin
from statistics import median

from vayupath.geo import EARTH_RADIUS_M
from vayupath.models import Batch, Fix

MIN_AIRCRAFT = 4
MIN_SHIFT_S = 1.5
MAX_SHIFT_S = 60.0
MAX_SPREAD_S = 1.0  # Aircraft must agree with each other this closely
MAX_AGE_S = 150.0


def seconds_off(old: Fix, new: Fix) -> float | None:
    """How many seconds ahead of its expected place the aircraft is. Negative means behind."""
    dt = new.t - old.t
    if abs(dt) > MAX_AGE_S or not old.speed or old.speed < 100 or old.track is None:
        return None
    if new.track is None or abs((new.track - old.track + 540) % 360 - 180) > 5:
        return None  # Turning aircraft leave their path for real
    north = radians(new.lat - old.lat) * EARTH_RADIUS_M
    east = radians(new.lon - old.lon) * EARTH_RADIUS_M * cos(radians((new.lat + old.lat) / 2))
    tr = radians(old.track)
    speed = (old.speed + (new.speed or old.speed)) / 2
    return (east * sin(tr) + north * cos(tr)) / speed - dt


class ClockFixer:
    def __init__(self) -> None:
        self._last: dict[str, Fix] = {}
        self.replies = self.corrected = 0

    def fix(self, batch: Batch) -> Batch:
        self.replies += 1
        off = [
            s
            for f in batch.fixes
            if not f.ground and (old := self._last.get(f.hex))
            if (s := seconds_off(old, f)) is not None
        ]
        shift = self._shift(off)
        if shift:
            self.corrected += 1
            fixes = [
                f.model_copy(update={"t": f.t + shift, "seen": f.seen + shift}) for f in batch.fixes
            ]
            batch = batch.model_copy(update={"fixes": fixes})
        for f in batch.fixes:
            old = self._last.get(f.hex)
            if not f.ground and (old is None or f.t > old.t):
                self._last[f.hex] = f
        limit = batch.t - MAX_AGE_S
        if self.replies % 50 == 0:
            self._last = {h: f for h, f in self._last.items() if f.t > limit}
        return batch

    @staticmethod
    def _shift(off: list[float]) -> float:
        if len(off) < MIN_AIRCRAFT:
            return 0.0
        mid = median(off)
        spread = median(abs(s - mid) for s in off)
        if not MIN_SHIFT_S <= abs(mid) <= MAX_SHIFT_S or spread > MAX_SPREAD_S:
            return 0.0
        return mid
