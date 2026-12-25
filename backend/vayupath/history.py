"""Serves the flight log for replay, one hour at a time."""

from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path

from vayupath.clock import ClockFixer
from vayupath.flights import Flights
from vayupath.recorder import read_file

KEEP_HOURS = 24
ROUTES = Flights()
COLUMNS = ("t", "lon", "lat", "alt", "speed", "track", "vrate", "ground")


def _path(log_dir: Path, hour: int) -> Path:
    when = datetime.fromtimestamp(hour * 3600, UTC)
    return log_dir / f"{when:%Y-%m-%d}" / f"{when:%H}.jsonl.gz"


def hours(log_dir: Path, now: float) -> list[int]:
    """Hours since 1970 that have data, within the last day."""
    this = int(now // 3600)
    return [h for h in range(this - KEEP_HOURS + 1, this + 1) if _path(log_dir, h).exists()]


def load_hour(log_dir: Path, hour: int, now: float) -> dict | None:
    if hour not in range(int(now // 3600) - KEEP_HOURS + 1, int(now // 3600) + 1):
        return None
    path = _path(log_dir, hour)
    if not path.exists():
        return None
    # The current hour is still growing, so its size is part of the cache key.
    return _read(path, hour, path.stat().st_size)


@lru_cache(maxsize=26)
def _read(path: Path, hour: int, size: int) -> dict:
    planes: dict[str, dict] = {}
    clock = ClockFixer()
    for batch in read_file(path):
        for f in sorted(clock.fix(batch).fixes, key=lambda f: f.t):
            p = planes.setdefault(f.hex, {"fixes": []})
            if f.callsign:
                p["callsign"] = f.callsign
                p["route"] = ROUTES.route(f.callsign)
            p["reg"], p["type"] = f.reg or p.get("reg"), f.type or p.get("type")
            if p["fixes"] and f.t <= p["fixes"][-1][0] + 0.5:
                continue
            p["fixes"].append([
                round(f.t, 1), round(f.lon, 4), round(f.lat, 4),
                None if f.alt is None else round(f.alt),
                None if f.speed is None else round(f.speed),
                None if f.track is None else round(f.track, 1),
                None if f.vrate is None else round(f.vrate, 1), int(f.ground),
            ])  # fmt: skip
    return {"hour": hour, "columns": COLUMNS, "aircraft": planes}
