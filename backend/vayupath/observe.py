"""Plain rules that point out unusual flying. These are observations, not incidents."""

from collections import deque
from itertools import pairwise

from vayupath.geo import distance_m
from vayupath.models import Fix

CODES = {
    "7500": "Sending code 7500 (unlawful interference)",
    "7600": "Sending code 7600 (radio failure)",
    "7700": "Sending code 7700 (general emergency)",
}
FAST_DESCENT_MS = -20.0  # About 3,900 ft a minute. Normal descents stay well under this
CIRCLE_MINUTES = 8.0
CIRCLE_WIDTH_M = 35_000.0
CIRCLE_FLOWN_M = 70_000.0


def _descending_fast(past: list[Fix]) -> bool:
    if len(past) < 2:
        return False
    a, b = past[-2:]
    if a.alt is None or b.alt is None or a.alt_src != b.alt_src or b.alt < 3000:
        return False
    # Both reports must say so, and the height must really have dropped that fast.
    dt = b.t - a.t
    rates = [f.vrate is not None and f.vrate <= FAST_DESCENT_MS for f in (a, b)]
    return all(rates) and 5 <= dt <= 150 and (b.alt - a.alt) / dt <= FAST_DESCENT_MS * 0.7


def _circling(past: list[Fix]) -> bool:
    last = past[-1]
    window = [f for f in past if last.t - f.t <= CIRCLE_MINUTES * 60 + 60]
    if len(window) < 6 or last.t - window[0].t < CIRCLE_MINUTES * 60:
        return False
    if any((f.alt or 0) < 1500 or (f.speed or 0) < 60 for f in window):
        return False
    if any(b.t - a.t > 150 for a, b in pairwise(window)):
        return False
    flown = sum((a.speed or 0) * (b.t - a.t) for a, b in pairwise(window))
    width = max(distance_m(a.lat, a.lon, b.lat, b.lon) for a in window for b in window)
    return flown >= CIRCLE_FLOWN_M and width <= CIRCLE_WIDTH_M


def observe(history: deque[Fix] | list[Fix]) -> list[str]:
    past = [f for f in history if not f.ground]
    if not past:
        return []
    notes = []
    code = past[-1].squawk
    # Codes are often dialled through while changing to another, so one report is not enough.
    if code in CODES and len(past) > 1 and past[-2].squawk == code:
        notes.append(CODES[code])
    if _descending_fast(past):
        notes.append("Descending unusually fast")
    if _circling(past):
        notes.append("Circling in a small area, such as a holding pattern")
    return notes
