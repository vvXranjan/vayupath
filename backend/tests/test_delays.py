"""Time lost before landing, with invented flights whose loss is known."""

from math import cos, radians

import pytest

from vayupath.delays import AIRPORTS, WINDOW_S, Delays, quick_minutes
from vayupath.models import Fix

LAT, LON, UP = AIRPORTS["BLR"]


def fly(d: Delays, hex_: str, start: float, minutes: float, *, gap=30, last=6.0, **more) -> float:
    """From 100 km west straight to the runway, taking this long from 75 km to 12 km."""
    speed = 63_000 / (minutes * 60)
    t, km = start, 100.0
    while km > last:
        lon = LON - km / 111.2 / cos(radians(LAT))
        height = UP + (3000 if km > 14 else 600)
        d.add(Fix(**{
            "hex": hex_, "t": t, "seen": t, "lat": LAT, "lon": lon, "alt": height,
            "speed": max(speed, 41), "track": 90, "vrate": -4,
        } | more))  # fmt: skip
        t += gap
        km -= speed * gap / 1000
    return t


def test_measures_a_known_loss():
    d = Delays()
    for i, lost in enumerate((0, 5, 5, 6)):
        end = fly(d, f"80000{i}", 300.0 * i, quick_minutes(0) + lost)
    got = d.summary(end)["BLR"]
    assert got["landings"] == 4 and got["minutes"] == pytest.approx(5, abs=0.6)
    assert set(d.summary(end)) == {"BLR"}


def test_needs_enough_landings_in_the_last_hour():
    d = Delays()
    for i in range(3):
        end = fly(d, f"80000{i}", 100.0 * i, 9)
    assert d.summary(end) == {}
    end = fly(d, "800009", 400.0, 9)
    assert "BLR" in d.summary(end)
    assert d.summary(end + WINDOW_S + 1) == {}


def test_quicker_than_quick_is_not_a_negative_delay():
    d = Delays()
    for i in range(5):
        end = fly(d, f"80000{i}", 50.0 * i, 7)
    assert d.summary(end)["BLR"]["minutes"] == 0


@pytest.mark.parametrize(
    "more",
    [{"gap": 400}, {"last": 20.0}, {"track": None}, {"vrate": 5}, {"alt": None}, {"ground": True}],
)
def test_leaves_out_what_it_cannot_judge(more):
    d = Delays()
    fly(d, "800001", 0.0, 10, **more)
    assert not d.lost["BLR"]


def test_going_around_counts_once():
    d = Delays()
    end = fly(d, "800001", 0.0, 10)
    fly(d, "800001", end + 60, 10)
    assert len(d.lost["BLR"]) == 1


def test_old_or_repeated_reports_change_nothing_and_memory_stays_small():
    d = Delays()
    end = fly(d, "800001", 0.0, 10)
    before = list(d.lost["BLR"])
    fly(d, "800001", 0.0, 10)
    assert list(d.lost["BLR"]) == before
    for i in range(500):
        fly(d, f"{i:06x}", end + i, 10)
    d.prune(end + 20_000)
    assert not d._last and not d._entered and not d._landed
    assert len(d.lost["BLR"]) <= 200


def test_more_turning_needs_more_time():
    minutes = [quick_minutes(a) for a in range(-10, 200, 5)]
    assert minutes == sorted(minutes) and minutes[0] == 8.5 and minutes[-1] == 13.2
