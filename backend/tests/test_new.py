"""Clock correction, the trained model, observations and replay history."""

import json
import random
from pathlib import Path

import numpy as np
import pytest

from vayupath import history
from vayupath.accuracy import Accuracy, measure
from vayupath.clock import ClockFixer
from vayupath.config import Settings
from vayupath.forecast import Forecaster, follow
from vayupath.geo import dead_reckon, distance_m
from vayupath.model import FEATURES, Model, Trees
from vayupath.models import Batch
from vayupath.observe import observe
from vayupath.recorder import Recorder
from vayupath.service import Service

from .test_logic import T0, fix
from .test_service import Fake, settings

MODEL = Path(__file__).parents[1] / "vayupath" / "model.npz"
PATHS = json.loads((Path(__file__).parents[2] / "shared" / "path_cases.json").read_text())


def fleet(t: float, n: int = 8, late: float = 0.0) -> Batch:
    """n aircraft flying straight. late: how old the positions really are."""
    fixes = []
    for i in range(n):
        track = i * 40.0
        lat, lon, _ = dead_reckon(15 + i, 78, None, 230, track, None, t - late - T0)
        fixes.append(fix(t, lat, lon, hex=f"8000{i:02x}", track=track))
    return Batch(t=t, fixes=fixes)


def test_clock_finds_a_late_reply():
    c = ClockFixer()
    c.fix(fleet(T0))
    fixed = c.fix(fleet(T0 + 60, late=8.0))
    assert c.corrected == 1
    assert all(f.t == pytest.approx(T0 + 52, abs=0.05) for f in fixed.fixes)
    # The next honest reply must be left alone.
    assert [f.t for f in c.fix(fleet(T0 + 120)).fixes] == [T0 + 120] * 8
    assert c.corrected == 1


def test_clock_needs_enough_aircraft_that_agree():
    c = ClockFixer()
    c.fix(fleet(T0, 3))
    c.fix(fleet(T0 + 60, 3, late=8.0))
    assert c.corrected == 0
    c = ClockFixer()
    c.fix(fleet(T0))
    mixed = fleet(T0 + 60)
    random.seed(1)
    fixes = [f.model_copy(update={"lat": f.lat + random.uniform(-0.05, 0.05)}) for f in mixed.fixes]
    c.fix(Batch(t=T0 + 60, fixes=fixes))
    assert c.corrected == 0


async def test_log_keeps_the_original_times(tmp_path):
    svc = Service(settings(tmp_path, use_model=False), Fake(), clock=lambda: T0 + 60)
    svc.handle(fleet(T0))
    svc.handle(fleet(T0 + 60, late=8.0))
    assert svc.clock_fixer.corrected == 1
    from vayupath.recorder import read_log

    assert [f.t for f in list(read_log(tmp_path / "log"))[1].fixes] == [T0 + 60] * 8


def test_trees_follow_cuts_and_missing_values():
    # Root: feature 0 <= 1 goes left (value 10), else right (value 20). Missing goes right.
    a = {
        "x_base": np.float64(1), "x_roots": np.array([0]), "x_feature": np.array([0, 0, 0]),
        "x_cut": np.array([1.0, 0, 0]), "x_left": np.array([1, 0, 0]),
        "x_right": np.array([2, 0, 0]), "x_nan_left": np.array([False, False, False]),
        "x_leaf": np.array([False, True, True]), "x_value": np.array([0, 10.0, 20.0]),
    }  # fmt: skip
    got = Trees(a, "x").predict(np.array([[1.0], [1.1], [np.nan]]))
    assert got.tolist() == [11, 21, 21]


def test_saved_model_matches_the_code():
    with np.load(MODEL) as z:
        assert tuple(z["features"]) == FEATURES


def test_paths_are_small_in_cruise_and_rings_only_grow():
    f = Forecaster(Model(MODEL))
    cruise = [straight_at(s) for s in (0, 60)]
    f.paths(cruise[:1])
    path = f.paths(cruise[1:])["800abc"]
    assert [p[0] for p in path] == [15, 30, 60, 90, 120]
    assert all(abs(p[1]) < 3000 and abs(p[2]) < 3000 for p in path)
    rings = [p[3] for p in path]
    assert rings == sorted(rings) and rings[0] > 0


def straight_at(s: float):
    lat, lon, _ = dead_reckon(20, 78, None, 230, 90, None, s)
    return fix(T0 + s, lat, lon)


def test_no_path_without_speed_or_on_the_ground():
    f = Forecaster(Model(MODEL))
    odd = [fix(T0, hex="000001", speed=None), fix(T0, hex="000002", ground=True)]
    assert f.paths(odd) == {}
    assert f.paths([]) == {}


@pytest.mark.parametrize("case", PATHS)
def test_shared_path_cases(case):
    f = fix(T0, case["lat"], case["lon"], speed=case["speed"], track=case["track"])
    lat, lon, size = follow(f, [tuple(p) for p in case["path"]], case["dt"])
    assert (lat, lon) == (pytest.approx(case["out"][0]), pytest.approx(case["out"][1]))
    assert size == pytest.approx(case["out"][2])


def test_model_is_scored_on_the_same_guesses_as_the_simple_one():
    a = Accuracy()
    for i in range(40):
        t, who = T0 + i * 10, f"0000{i:02x}"
        # The model says "500 m further on, and I am sure to 100 m". The aircraft does just that.
        a.add(fix(t, hex=who), [(60, 500, 0, 100), (120, 1000, 0, 200)])
        lat, lon, _ = dead_reckon(20, 78, None, 230, 90, None, 60 + 500 / 230)
        a.add(fix(t + 60, lat, lon, hex=who))
    c = a.check()
    assert c["method"] == "model" and c["n"] == 40 and c["held"] == 1
    assert c["gain"]["simple_p50"] == 500 and c["gain"]["model_p50"] == 0


def test_recording_measures_the_same_way():
    batches = [fleet(T0 + s) for s in range(0, 600, 60)]
    assert measure(batches).summary()["check"]["method"] == "simple"
    assert measure(batches, Forecaster(Model(MODEL))).check()["method"] == "model"


def test_missing_model_file_falls_back(tmp_path):
    s = Settings(_env_file=None, data_dir=tmp_path, model_file=tmp_path / "none.npz")
    assert Service(s, Fake()).forecaster is None


def test_code_must_be_seen_twice():
    one = fix(T0, squawk="7700")
    assert observe([one]) == []
    assert "7700" in observe([one, fix(T0 + 60, squawk="7700")])[0]
    assert observe([one, fix(T0 + 60, squawk="2145")]) == []


def test_fast_descent_needs_the_height_to_drop():
    a = fix(T0, alt=9000.0, vrate=-25.0)
    assert observe([a, fix(T0 + 60, alt=7500.0, vrate=-25.0)]) == ["Descending unusually fast"]
    assert observe([a, fix(T0 + 60, alt=8990.0, vrate=-25.0)]) == []
    assert observe([a, fix(T0 + 60, alt=8400.0, vrate=-10.0)]) == []


def test_circling_and_straight_flight():
    hold = []
    for i in range(12):
        angle = np.radians(i * 60)
        hold.append(
            fix(T0 + i * 60, 20 + 0.08 * np.sin(angle), 78 + 0.08 * np.cos(angle), alt=3000)
        )
    assert distance_m(hold[0].lat, hold[0].lon, hold[3].lat, hold[3].lon) > 10_000
    assert observe(hold) == ["Circling in a small area, such as a holding pattern"]
    assert observe(hold[:6]) == []
    assert observe([straight_at(s) for s in range(0, 720, 60)]) == []


def test_history_lists_and_reads_hours(tmp_path):
    r = Recorder(tmp_path)
    r.write(Batch(t=T0, fixes=[fix(T0, callsign="IGO1"), fix(T0 - 20, hex="800def")]))
    r.write(Batch(t=T0 + 60, fixes=[fix(T0 + 60)]))
    hour = int(T0 // 3600)
    now = T0 + 3600
    assert history.hours(tmp_path, now) == [hour]
    body = history.load_hour(tmp_path, hour, now)
    assert body["aircraft"]["800abc"]["callsign"] == "IGO1"
    assert [f[0] for f in body["aircraft"]["800abc"]["fixes"]] == [T0, T0 + 60]
    assert history.load_hour(tmp_path, hour, now + 48 * 3600) is None
    assert history.load_hour(tmp_path, hour + 1, now) is None
    # New data in the same hour must show up.
    r.write(Batch(t=T0 + 120, fixes=[fix(T0 + 120)]))
    assert len(history.load_hour(tmp_path, hour, now)["aircraft"]["800abc"]["fixes"]) == 3
