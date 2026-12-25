import json
import random
from pathlib import Path

import pytest

from vayupath.accuracy import Accuracy, percentile, ring, situation
from vayupath.coverage import Coverage, cells_in
from vayupath.geo import dead_reckon
from vayupath.models import Batch, Fix
from vayupath.recorder import Recorder, read_log
from vayupath.tracker import Tracker

T0 = 1_798_113_600.0  # On the hour


def fix(t: float, lat=20.0, lon=78.0, hex="800abc", **kw) -> Fix:
    base = {"alt": 10_000.0, "alt_src": "geo", "speed": 230.0, "track": 90.0, "vrate": 0.0}
    return Fix(hex=hex, t=t, seen=t, lat=lat, lon=lon, **(base | kw))


def straight(t: float) -> Fix:
    lat, lon, _ = dead_reckon(20, 78, None, 230, 90, None, t - T0)
    return fix(t, lat, lon)


def test_tracker_ignores_repeats_and_old_news():
    tr = Tracker(300, 40)
    assert len(tr.ingest(Batch(t=T0, fixes=[fix(T0)]))) == 1
    assert tr.ingest(Batch(t=T0 + 1, fixes=[fix(T0 + 0.2), fix(T0 - 20)])) == []
    assert tr.ingest(Batch(t=T0 + 400, fixes=[fix(T0 + 50)])) == []


def test_tracker_keeps_callsign_limits_trail_and_expires():
    tr = Tracker(300, 3)
    for i in range(5):
        tr.ingest(Batch(t=T0 + i, fixes=[fix(T0 + i, callsign="IGO1" if i == 0 else None)]))
    assert tr.tracks["800abc"].fix.callsign == "IGO1"
    assert len(tr.tracks["800abc"].trail) == 3
    assert tr.expire(T0 + 304) == []
    assert tr.expire(T0 + 305) == ["800abc"]
    assert tr.tracks == {}


def test_percentile():
    assert percentile([5.0], 0.9) == 5
    assert percentile([0.0, 10.0], 0.5) == 5
    assert percentile([float(i) for i in range(11)], 0.9) == 9


def test_offset_position_gives_that_error():
    a = Accuracy()
    a.add(straight(T0))
    lat, lon, _ = dead_reckon(20, 78, None, 230, 90, None, 60)
    a.add(fix(T0 + 60, lat + 0.01, lon, alt=10_050))
    row = a.summary()["rows"][0]
    assert row["ahead_s"] == 60 and row["n"] == 1 and row["enough"] is False
    assert row["p50_m"] == pytest.approx(1112, abs=1)
    assert row["up_p50_m"] == 50


def test_one_sample_per_horizon_and_duplicates_ignored():
    a = Accuracy()
    for s in (0, 5, 10, 60, 60.2):
        a.add(straight(T0 + s))
    assert {r["ahead_s"]: r["n"] for r in a.summary()["rows"]} == {8: 2, 60: 1}


def test_impossible_jump_is_not_scored():
    a = Accuracy()
    a.add(straight(T0))
    a.add(fix(T0 + 60, lat=25))
    assert a.summary()["rows"] == [] and a.summary()["jumps_excluded"] == 1


RING_CASES = json.loads((Path(__file__).parents[2] / "shared" / "ring_cases.json").read_text())


@pytest.mark.parametrize("case", RING_CASES, ids=lambda c: c["name"])
def test_shared_ring_cases(case):
    metres, measured = ring(case["rings"], case["group"], case["age"], case["speed"])
    assert metres == pytest.approx(case["metres"])
    assert measured is case["measured"]


def test_situation():
    assert situation(fix(T0)) == "cruise"
    assert situation(fix(T0, vrate=-8.0)) == "changing"
    assert situation(fix(T0, vrate=-8.0, alt=2000.0)) == "busy"
    assert situation(fix(T0, turn=-1.5)) == "busy"
    assert situation(fix(T0, alt=None, alt_src=None)) == "busy"


def feed(a: Accuracy, planes: int, spread, start=T0, prefix="a") -> None:
    """Each plane is heard twice, 60 s apart, with a random sideways error."""
    rng = random.Random(1)
    lat, lon, _ = dead_reckon(20, 78, None, 230, 90, None, 60)
    for i in range(planes):
        t = start + i * 10
        who = f"{prefix}{i:05x}"
        a.add(fix(t, hex=who))
        off = abs(rng.gauss(0, spread(i))) / 111_195
        a.add(fix(t + 0.001 + 60, lat + off, lon, hex=who))


def test_ring_is_checked_before_it_learns():
    a = Accuracy()
    feed(a, 30, lambda i: 500)
    assert a.check()["n"] == 0  # Nothing is claimed until a ring has been measured
    a.learn()
    a.add(fix(T0 + 9000, hex="bbbbbb"))
    a.add(fix(T0 + 9060, 20.2, 78.1, hex="bbbbbb", speed=0.0))
    # A huge miss counts as outside, even though it is then learned from.
    assert a.check()["n"] == 1 and a.check()["held"] == 0


def test_steady_errors_reach_the_goal():
    a = Accuracy()
    feed(a, 3000, lambda i: 500)
    assert a.check()["held"] == pytest.approx(0.9, abs=0.02)


def test_check_exposes_a_ring_that_became_too_small():
    a = Accuracy()
    feed(a, 300, lambda i: 200)
    before = a.check()
    feed(a, 100, lambda i: 5000, start=T0 + 10_000, prefix="b")
    after = a.check()
    held = after["held"] * after["n"] - before["held"] * before["n"]
    assert held / (after["n"] - before["n"]) < 0.5


def test_older_guesses_never_look_more_certain():
    a = Accuracy()
    for age, metres in ((30, 900.0), (60, 400.0)):
        a._across[("all", age)].extend([metres] * 40)
    a.learn()
    assert a.rings["all"] == [(30, 900), (60, 900)]


def test_different_altitude_sources_are_not_compared():
    a = Accuracy()
    a.add(straight(T0))
    f = straight(T0 + 60).model_copy(update={"alt_src": "baro"})
    a.add(f)
    assert "up_p50_m" not in a.summary()["rows"][0]


def test_prune_forgets_old_aircraft():
    a = Accuracy()
    a.add(straight(T0))
    a.add(fix(T0 + 1000, hex="800def"))
    a.prune()
    assert set(a._past) == {"800def"}


def test_coverage_counts_hours_and_aircraft():
    c = Coverage()
    area = (20.5, 78.5, 150_000.0)
    c.add(Batch(t=T0, fixes=[fix(T0, 20.5, 78.5), fix(T0, 20.6, 78.6)], area=area))
    c.add(Batch(t=T0 + 60, fixes=[fix(T0, 20.5, 78.5, hex="800def")], area=area))
    c.add(Batch(t=T0 + 3600, fixes=[], area=area))
    cells = {(la, lo): (h, r) for la, lo, h, r in c.summary()["cells"]}
    assert cells[(20, 78)] == (2, 1.0)  # Two aircraft in two hours
    assert cells[(21, 78)] == (2, 0)
    assert (30, 78) not in cells
    assert len(cells) == len(cells_in(area))


def test_log_round_trip_and_damage(tmp_path):
    r = Recorder(tmp_path)
    b = Batch(t=T0, fixes=[fix(T0)], area=(20.0, 78.0, 1000.0))
    r.write(b)
    r.write(b.model_copy(update={"t": T0 + 5}))
    assert [x.t for x in read_log(tmp_path)] == [T0, T0 + 5]
    assert next(read_log(tmp_path)) == b
    assert list(read_log(tmp_path, since=T0 + 7200)) == []
    path = next(tmp_path.glob("*/*.gz"))
    path.write_bytes(path.read_bytes()[:-6])
    assert next(read_log(tmp_path)).t == T0
