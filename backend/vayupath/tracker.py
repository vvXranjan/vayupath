"""Keeps the newest position and a short trail for each aircraft."""

from collections import deque
from dataclasses import dataclass, field

from vayupath.forecast import Path
from vayupath.models import Batch, Fix
from vayupath.observe import observe


@dataclass
class Track:
    fix: Fix
    trail: deque[tuple[float, float, float, float]] = field(default_factory=deque)
    past: deque[Fix] = field(default_factory=lambda: deque(maxlen=60))
    path: Path | None = None
    notes: list[str] = field(default_factory=list)


class Tracker:
    def __init__(self, expire_s: float, trail_points: int) -> None:
        self.expire_s = expire_s
        self.trail_points = trail_points
        self.tracks: dict[str, Track] = {}

    def clear(self) -> None:
        self.tracks.clear()

    def ingest(self, batch: Batch) -> list[Fix]:
        """Store the batch. Returns only the fixes that are newer than what we had."""
        fresh = []
        for fix in batch.fixes:
            if batch.t - fix.t > self.expire_s:
                continue
            old = self.tracks.get(fix.hex)
            # Circles overlap, so the same position often arrives twice.
            if old and fix.t <= old.fix.t + 0.5:
                continue
            if old and fix.callsign is None and old.fix.callsign:
                fix = fix.model_copy(update={"callsign": old.fix.callsign})
            if old is None:
                old = self.tracks[fix.hex] = Track(fix, deque(maxlen=self.trail_points))
            old.fix = fix
            old.trail.append((round(fix.lon, 5), round(fix.lat, 5), round(fix.alt or 0), fix.t))
            old.past.append(fix)
            old.path, old.notes = None, observe(old.past)
            fresh.append(fix)
        return fresh

    def expire(self, now: float) -> list[str]:
        gone = [h for h, tr in self.tracks.items() if now - tr.fix.t > self.expire_s]
        for h in gone:
            del self.tracks[h]
        return gone
