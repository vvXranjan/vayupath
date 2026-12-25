"""Rough handling: random garbage, broken files, wrong clocks and a full disk."""

import asyncio
import gzip
import json
import random
import time

import pytest

from vayupath import history
from vayupath.accuracy import Accuracy
from vayupath.clock import ClockFixer
from vayupath.forecast import Forecaster
from vayupath.model import Model
from vayupath.models import Batch, Fix
from vayupath.observe import observe
from vayupath.recorder import Recorder, read_file, read_log
from vayupath.routes import Routes
from vayupath.service import Service
from vayupath.sources.base import SourceError
from vayupath.sources.circles import parse_aircraft, parse_response
from vayupath.sources.opensky import parse_state

from .test_logic import T0, fix
from .test_new import MODEL
from .test_service import Fake, settings, until

ODD = [None, True, "", "ground", "NaN", -1, 0, 1e308, -1e308, float("nan"), float("inf"), [], {},
       "\u202e<img src=x onerror=alert(1)>", 91, 181, 2**70]  # fmt: skip
KEYS = ("hex", "lat", "lon", "seen", "seen_pos", "alt_baro", "alt_geom", "gs", "track", "roll",
        "geom_rate", "baro_rate", "track_rate", "nic", "nac_p", "flight", "r", "t",
        "squawk")  # fmt: skip


def garbage(rng: random.Random) -> dict:
    good = {"hex": "800abc", "lat": 20.0, "lon": 78.0, "seen": 1.0, "seen_pos": 1.0,
            "alt_geom": 30000, "gs": 450, "track": 90, "geom_rate": 0,
            "flight": "IGO1"}  # fmt: skip
    for k in rng.sample(KEYS, rng.randint(1, 6)):
        good[k] = rng.choice(ODD)
    return good


def test_garbage_never_crashes_and_never_gets_through():
    rng = random.Random(4)
    model = Forecaster(Model(MODEL))
    accuracy, clock = Accuracy(), ClockFixer()
    kept = 0
    for i in range(400):
        now, fixes = parse_response(
            {"now": (T0 + i) * 1000, "ac": [garbage(rng) for _ in range(10)]}
        )
        batch = clock.fix(Batch(t=now, fixes=fixes))
        paths = model.paths(batch.fixes)
        for f in batch.fixes:
            kept += 1
            assert -90 <= f.lat <= 90 and f.t <= now
            accuracy.add(f, paths.get(f.hex))
            observe([f, f])
        # What goes to browsers must be strict JSON: no NaN or Infinity.
        json.dumps([f.model_dump() for f in batch.fixes], allow_nan=False)
        json.dumps(accuracy.live(), allow_nan=False)
    assert kept > 100
    json.dumps(accuracy.summary(), allow_nan=False)


def test_garbage_rows_from_opensky():
    rng = random.Random(5)
    for _ in range(3000):
        row = [rng.choice([*ODD, "800abc", 20.0, 78.0]) for _ in range(rng.randint(0, 19))]
        parse_state(row)
    for body in ODD:
        parse_state(body)


@pytest.mark.parametrize("value", [1e308, 2**70])
def test_absurd_numbers_are_refused(value):
    row = {"hex": "800abc", "lat": 20, "lon": 78, "seen_pos": 0, "gs": value, "alt_geom": value}
    f = parse_aircraft(row, T0)
    assert f is None or (f.speed is None and f.alt is None)


def test_every_kind_of_broken_log(tmp_path):
    Recorder(tmp_path).write(Batch(t=T0, fixes=[fix(T0)]))
    good = next(tmp_path.glob("*/*.gz"))
    folder = good.parent
    whole = good.read_bytes()
    (folder / "23.jsonl.gz").write_bytes(b"")
    (folder / "22.jsonl.gz").write_bytes(b"not gzip at all")
    (folder / "21.jsonl.gz").write_bytes(whole[: len(whole) // 2])
    (folder / "20.jsonl.gz").write_bytes(
        gzip.compress(b'{"t": 1}\n[]\nnull\n\xff\xfe\n{"t":"x"}\n')
    )
    (folder / "19.jsonl.gz").write_bytes(whole + b"\x00" * 50)
    (folder / "xx.jsonl.gz").write_bytes(whole)
    (tmp_path / "notes").mkdir()
    (tmp_path / "notes" / "01.jsonl.gz").write_bytes(whole)
    batches = list(read_log(tmp_path))
    assert any(b.t == T0 for b in batches)
    for path in folder.glob("*.gz"):
        list(read_file(path))
    now = T0 + 6 * 3600
    for hour in history.hours(tmp_path, now):
        history.load_hour(tmp_path, hour, now)
    Routes(tmp_path).last_day(now)


def test_full_disk_does_not_stop_the_map(tmp_path, monkeypatch):
    svc = Service(settings(tmp_path), Fake())

    def full(self, batch):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(Recorder, "write", full)
    svc.handle(Batch(t=time.time(), fixes=[fix(time.time())]))
    assert len(svc.tracker.tracks) == 1


def test_clock_going_backwards(tmp_path):
    now = [T0 + 1000]
    svc = Service(settings(tmp_path), Fake(), clock=lambda: now[0])
    svc.handle(Batch(t=now[0], fixes=[fix(now[0])]))
    now[0] -= 600
    svc.handle(Batch(t=now[0], fixes=[fix(now[0], hex="800def")]))
    json.loads(svc.snapshot())
    now[0] += 5000
    svc.handle(Batch(t=now[0], fixes=[]))
    assert svc.tracker.tracks == {}


async def test_an_unexpected_error_does_not_end_the_poller(tmp_path):
    svc = Service(settings(tmp_path, always_poll=True), Fake([RuntimeError("surprise")]))
    svc.retry_s = 0.01
    task = asyncio.create_task(svc.run())
    await until(lambda: svc.main.calls > 2)
    assert not task.done() and svc.health()["ok"]
    task.cancel()


async def test_many_viewers_come_and_go(tmp_path):
    svc = Service(settings(tmp_path, max_viewers=500), Fake())
    now = time.time()
    svc.handle(Batch(t=now, fixes=[fix(now)]))
    streams = [svc.stream() for _ in range(300)]
    for s in streams:
        await anext(s)
    svc.handle(Batch(t=now + 60, fixes=[fix(now + 60)]))
    for s in streams[::2]:
        await s.aclose()
    assert svc.viewers == 150
    assert '"update"' in await anext(streams[1])
    svc.end_streams()


async def test_live_and_recording_both_failing(tmp_path):
    cfg = settings(tmp_path, always_poll=True, demo_after_s=0)
    cfg.demo_file.write_bytes(b"broken")
    svc = Service(cfg, Fake([SourceError("down", 0)] * 3))
    svc.fail = lambda e: 0.01
    task = asyncio.create_task(svc.run())
    await until(lambda: svc.main.calls > 3)
    assert svc.meta()["mode"] == "live"
    task.cancel()


def test_memory_stays_flat_over_a_simulated_week(tmp_path):
    a, clock, model = Accuracy(keep=50), ClockFixer(), Forecaster(Model(MODEL))
    now = [T0]
    cfg = settings(tmp_path, write_log=False, use_model=False)
    svc = Service(cfg, Fake(), clock=lambda: now[0])
    for day in range(7 * 24):
        t = now[0] = T0 + day * 3600
        fixes = [fix(t, hex=f"{day * 50 + i:06x}") for i in range(50)]
        batch = clock.fix(Batch(t=t, fixes=fixes))
        for f in batch.fixes:
            a.add(f)
        a.prune()
        model.paths(batch.fixes)
        svc.handle(batch)
    assert len(a._past) <= 100 and len(svc.tracker.tracks) <= 100
    assert len(clock._last) <= 3000 and len(model._past) <= 3050


@pytest.mark.parametrize(
    ("extra", "want"),
    [
        ({"roll": 24.6, "turn": 0.0}, 24.6),  # The aircraft's own report wins
        ({"turn": 3.0, "speed": 100.0}, 28.1),  # A normal airliner turn near an airport
        ({"turn": -3.0, "speed": 100.0}, -28.1),
        ({"turn": 60.0, "speed": 300.0}, 45.0),  # Nonsense is capped
        ({"turn": 1.0}, None),
        ({}, None),
        ({"roll": 3.0, "ground": True}, None),
    ],
)
def test_bank_angle(extra: dict, want: float | None) -> None:
    from vayupath.service import bank_angle

    got = bank_angle(Fix(hex="abcdef", t=1, seen=1, lat=20, lon=78, **extra))
    assert got == (want if want is None else pytest.approx(want, abs=0.1))
