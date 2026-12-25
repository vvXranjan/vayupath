import json
from pathlib import Path

import pytest

from vayupath.geo import dead_reckon, distance_m, move

VECTORS = json.loads((Path(__file__).parents[2] / "shared" / "motion_cases.json").read_text())


def test_one_degree_of_latitude():
    assert distance_m(20, 78, 21, 78) == pytest.approx(111_195, abs=1)


def test_move_north_and_east():
    lat, lon = move(0, 0, 0, 111_195)
    assert (lat, lon) == (pytest.approx(1, abs=1e-4), pytest.approx(0, abs=1e-9))
    lat, lon = move(0, 0, 90, 111_195)
    assert (lat, lon) == (pytest.approx(0, abs=1e-9), pytest.approx(1, abs=1e-4))


@pytest.mark.parametrize("bearing", range(0, 360, 45))
def test_move_covers_the_distance(bearing):
    lat, lon = move(28.6, 77.1, bearing, 50_000)
    assert distance_m(28.6, 77.1, lat, lon) == pytest.approx(50_000, abs=0.5)


def test_missing_values_leave_the_position_alone():
    assert dead_reckon(20, 78, 9000, None, 90, None, 60) == (20, 78, 9000)
    assert dead_reckon(20, 78, None, None, None, 5, 60) == (20, 78, None)


def test_never_goes_below_sea_level():
    assert dead_reckon(20, 78, 100, None, None, -10, 60)[2] == 0


@pytest.mark.parametrize("case", VECTORS)
def test_shared_cases(case):
    lat, lon, alt = dead_reckon(**case["in"])
    assert lat == pytest.approx(case["out"][0], abs=1e-9)
    assert lon == pytest.approx(case["out"][1], abs=1e-9)
    assert alt == pytest.approx(case["out"][2], abs=1e-6)
