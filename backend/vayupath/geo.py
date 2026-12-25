"""Geometry on a sphere. The browser uses the same formulas (frontend/src/motion.ts)."""

from math import asin, atan2, cos, degrees, radians, sin, sqrt

EARTH_RADIUS_M = 6_371_008.8
NM = 1852.0
FT = 0.3048
KT = NM / 3600

# Rough box from the handoff. It includes parts of neighbouring countries.
LAT_MIN, LAT_MAX = 6.0, 37.5
LON_MIN, LON_MAX = 68.0, 97.5


def in_box(lat: float, lon: float) -> bool:
    return LAT_MIN <= lat <= LAT_MAX and LON_MIN <= lon <= LON_MAX


def distance_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = radians(lat1), radians(lat2)
    a = sin((p2 - p1) / 2) ** 2 + cos(p1) * cos(p2) * sin(radians(lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_M * asin(min(1.0, sqrt(a)))


def move(lat: float, lon: float, bearing_deg: float, dist_m: float) -> tuple[float, float]:
    """Travel dist_m along a great circle that starts at the given bearing."""
    d = dist_m / EARTH_RADIUS_M
    b, p, lam = radians(bearing_deg), radians(lat), radians(lon)
    p2 = asin(sin(p) * cos(d) + cos(p) * sin(d) * cos(b))
    lam2 = lam + atan2(sin(b) * sin(d) * cos(p), cos(d) - sin(p) * sin(p2))
    return degrees(p2), (degrees(lam2) + 540) % 360 - 180


# A descent is only guessed this far. Longer, and an aircraft we lost far from the runway would
# sink into the town below. Same value in motion.ts.
SINK_GUESS_S = 45.0


def dead_reckon(
    lat: float,
    lon: float,
    alt_m: float | None,
    speed_ms: float | None,
    track_deg: float | None,
    vrate_ms: float | None,
    dt_s: float,
) -> tuple[float, float, float | None]:
    """Assume speed, track and climb stay constant for dt_s seconds, a descent for at most 45."""
    if speed_ms is not None and track_deg is not None:
        lat, lon = move(lat, lon, track_deg, speed_ms * dt_s)
    if alt_m is not None and vrate_ms is not None:
        alt_m = max(0.0, alt_m + vrate_ms * (min(dt_s, SINK_GUESS_S) if vrate_ms < 0 else dt_s))
    return lat, lon, alt_m
