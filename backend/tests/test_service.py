import asyncio
import json
import time
import zlib

import httpx
import pytest

from vayupath import service
from vayupath.app import create_app, squeezed
from vayupath.config import Settings
from vayupath.models import Batch
from vayupath.recorder import Recorder
from vayupath.service import QUEUE_SIZE, Service
from vayupath.sources.base import SourceError
from vayupath.sources.recording import Recording

from .test_logic import fix


class Fake:
    name, mode, attribution, attribution_url = "fake", "live", "test data", ""

    def __init__(self, script=()):
        self.script, self.calls = list(script), 0

    def delay_s(self):
        return 0.01

    async def next_batch(self):
        self.calls += 1
        item = self.script.pop(0) if self.script else None
        if isinstance(item, Exception):
            raise item
        now = time.time()
        return item or Batch(t=now, fixes=[fix(now)])

    async def close(self):
        pass


def settings(tmp_path, **kw) -> Settings:
    return Settings(_env_file=None, data_dir=tmp_path, web_dir=tmp_path / "none", **kw)


def body(event: str) -> dict:
    return json.loads(event.split("data: ", 1)[1])


async def until(check):
    async with asyncio.timeout(3):
        while not check():  # noqa: ASYNC110
            await asyncio.sleep(0.005)


async def test_viewer_gets_snapshot_then_updates(tmp_path):
    svc = Service(settings(tmp_path), Fake())
    now = time.time()
    svc.handle(Batch(t=now, fixes=[fix(now)]))
    s = svc.stream()
    first = body(await anext(s))
    assert first["type"] == "snapshot"
    assert first["aircraft"][0]["trail"] == [[78.0, 20.0, 10000]]
    svc.handle(Batch(t=now + 60, fixes=[fix(now + 60)]))
    second = body(await anext(s))
    assert second["type"] == "update" and second["aircraft"][0]["hex"] == "800abc"
    assert svc.viewers == 1
    await s.aclose()
    assert svc.viewers == 0


async def test_polling_pauses_and_resumes(tmp_path):
    src = Fake()
    svc = Service(settings(tmp_path, idle_pause_s=0.05), src)
    task = asyncio.create_task(svc.run())
    await until(lambda: svc.paused)
    calls = src.calls
    await asyncio.sleep(0.05)
    assert src.calls == calls and svc.health()["ok"]
    s = svc.stream()
    await anext(s)
    await until(lambda: src.calls > calls)
    await s.aclose()
    task.cancel()


def test_backoff_doubles_is_capped_and_obeys_the_server(tmp_path):
    svc = Service(settings(tmp_path), Fake())
    assert [svc.fail(SourceError("x")) for _ in range(7)] == [10, 20, 40, 80, 160, 300, 300]
    assert svc.fail(SourceError("x", 900)) == 900
    assert not svc.health()["ok"]
    svc.handle(Batch(t=time.time(), fixes=[]))
    assert svc.fail(SourceError("x")) == 10


async def test_slow_viewer_is_dropped_without_hurting_others(tmp_path):
    svc = Service(settings(tmp_path), Fake())
    s = svc.stream()
    await anext(s)
    for _ in range(QUEUE_SIZE + 1):
        svc.handle(Batch(t=time.time(), fixes=[]))
    assert svc.viewers == 0
    with pytest.raises(StopAsyncIteration):
        await anext(s)


async def test_streams_end_when_the_server_stops(tmp_path):
    svc = Service(settings(tmp_path), Fake())
    s = svc.stream()
    await anext(s)
    svc.handle(Batch(t=time.time(), fixes=[]))
    svc.end_streams()
    with pytest.raises(StopAsyncIteration):
        await anext(s)
    assert svc.viewers == 0


async def test_viewer_limit(tmp_path):
    svc = Service(settings(tmp_path, max_viewers=1), Fake())
    s = svc.stream()
    await anext(s)
    assert [event async for event in svc.stream()] == ["retry: 30000\n\n"]
    assert svc.viewers == 1
    await s.aclose()


async def test_recording_plays_when_live_fails_and_is_not_logged(tmp_path):
    cfg = settings(tmp_path, demo_after_s=0, live_retry_s=0.3, always_poll=True)
    rec = Recorder(tmp_path / "rec")
    old = 1_798_113_600.0
    rec.write(Batch(t=old, fixes=[fix(old)]))
    rec.write(Batch(t=old + 0.05, fixes=[fix(old + 0.05)]))
    next((tmp_path / "rec").glob("*/*.gz")).rename(cfg.demo_file)

    svc = Service(cfg, Fake([SourceError("down", 0)]))
    task = asyncio.create_task(svc.run())
    await until(lambda: svc.meta()["mode"] == "recording" and svc.tracker.tracks)
    assert svc.meta()["recorded_at"] == old
    assert abs(next(iter(svc.tracker.tracks.values())).fix.t - time.time()) < 5
    assert not cfg.log_dir.exists()  # Recorded data must never enter the live log
    # The failed request asked for a 10 s wait, so live is tried again only after that.
    assert svc.main.calls == 1
    task.cancel()


async def test_used_up_limit_plays_the_recording_at_once(tmp_path):
    cfg = settings(tmp_path, always_poll=True)  # demo_after_s keeps its normal 180 s
    rec = Recorder(tmp_path / "rec")
    old = 1_798_113_600.0
    for s in (0, 0.05):
        rec.write(Batch(t=old + s, fixes=[fix(old + s)]))
    next((tmp_path / "rec").glob("*/*.gz")).rename(cfg.demo_file)
    svc = Service(cfg, Fake([SourceError("used up", 30_000, used_up=True)]))
    task = asyncio.create_task(svc.run())
    await until(lambda: svc.meta()["mode"] == "recording" and svc.tracker.tracks)
    assert svc.meta()["back_at"] == pytest.approx(time.time() + 30_005, abs=5)
    assert svc.main.calls == 1
    task.cancel()


def test_each_source_keeps_its_own_log(tmp_path):
    assert settings(tmp_path).log_dir != settings(tmp_path, source="adsbfi").log_dir


async def test_returns_to_live(tmp_path):
    cfg = settings(tmp_path, always_poll=True)
    src = Fake()
    svc = Service(cfg, src)
    demo = Fake()
    demo.mode = "recording"
    svc.current = demo
    task = asyncio.create_task(svc.run())
    await until(lambda: svc.current is src)
    assert svc.meta()["mode"] == "live"
    task.cancel()


async def test_warm_start_restores_coverage_and_aircraft(tmp_path):
    cfg = settings(tmp_path)
    one = Service(cfg, Fake())
    now = time.time()
    one.handle(Batch(t=now, fixes=[fix(now)]))
    two = Service(cfg, Fake())
    two.warm_start()
    assert two.coverage.summary()["cells"] == one.coverage.summary()["cells"]
    assert set(two.tracker.tracks) == {"800abc"}


async def test_http_endpoints(tmp_path):
    svc = Service(settings(tmp_path), Fake())
    app = create_app(settings(tmp_path), svc)
    async with app.router.lifespan_context(app):
        await until(lambda: svc.last_ok)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
            assert (await c.get("/api/health")).json()["ok"] is True
            assert (await c.get("/api/coverage")).json()["cells"]
            assert (await c.get("/api/accuracy")).json()["method"] == "dead reckoning"
            svc.settings.max_viewers = 0
            assert (await c.get("/api/stream")).status_code == 503


def test_secret_is_hidden_when_settings_are_printed(tmp_path):
    assert "hunter2" not in repr(settings(tmp_path, opensky_client_secret="hunter2"))


async def test_server_stays_awake_while_the_recording_loads(tmp_path, monkeypatch):
    class Slow(Recording):
        def __init__(self, *args):
            time.sleep(0.4)  # As on a small free server
            super().__init__(*args)

    monkeypatch.setattr(service, "Recording", Slow)
    monkeypatch.setattr(service, "HEARTBEAT_S", 0.05)
    cfg = settings(tmp_path, always_poll=True)
    rec = Recorder(tmp_path / "rec")
    for i in range(3):
        rec.write(Batch(t=1_790_000_000.0 + i, fixes=[fix(1_790_000_000.0 + i)]))
    next((tmp_path / "rec").glob("*/*.gz")).rename(cfg.demo_file)
    svc = Service(cfg, Fake([SourceError("used up", 5000, used_up=True)]))
    viewer = svc.stream()
    await anext(viewer)
    task = asyncio.create_task(svc.run())
    longest, last = 0.0, time.monotonic()
    async with asyncio.timeout(3):
        while svc.current is svc.main:
            await asyncio.sleep(0.01)
            longest, last = max(longest, time.monotonic() - last), time.monotonic()
    assert longest < 0.2  # The server was never blocked for the whole load
    assert [body(await anext(viewer))["type"] for _ in range(3)] == ["status"] * 3
    await viewer.aclose()
    task.cancel()


async def test_compressed_stream_holds_nothing_back(tmp_path):
    svc = Service(settings(tmp_path), Fake())
    stream, unpack = squeezed(svc.stream()), zlib.decompressobj(wbits=31)
    # Each event can be read in full as soon as it is sent.
    assert body(unpack.decompress(await anext(stream)).decode())["type"] == "snapshot"
    now = time.time()
    svc.handle(Batch(t=now, fixes=[fix(now)]))
    assert body(unpack.decompress(await anext(stream)).decode())["type"] == "update"
    assert svc.viewers == 1
    await stream.aclose()
    assert svc.viewers == 0
