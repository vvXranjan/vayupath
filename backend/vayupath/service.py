"""The single process that polls a source and feeds every viewer."""

import asyncio
import contextlib
import json
import logging
import time
from collections.abc import AsyncGenerator, Callable
from math import atan, degrees, radians

from vayupath.accuracy import Accuracy, situation
from vayupath.clock import ClockFixer
from vayupath.config import Settings
from vayupath.coverage import Coverage
from vayupath.delays import Delays
from vayupath.flights import Flights
from vayupath.forecast import Forecaster
from vayupath.model import Model
from vayupath.models import Batch, Fix
from vayupath.recorder import Recorder, read_log
from vayupath.sources.base import Source, SourceError
from vayupath.sources.circles import AdsbFi, AdsbLol
from vayupath.sources.opensky import OpenSky
from vayupath.sources.recording import Recording
from vayupath.sources.simulator import Simulator
from vayupath.tracker import Track, Tracker

log = logging.getLogger(__name__)
QUEUE_SIZE = 32
HEARTBEAT_S = 10.0


def make_source(s: Settings) -> Source:
    match s.source:
        case "adsblol":
            return AdsbLol(s.adsblol_interval_s)
        case "adsbfi":
            return AdsbFi(s.adsbfi_interval_s)
        case "opensky":
            return OpenSky(
                s.opensky_client_id,
                s.opensky_client_secret.get_secret_value(),
                s.opensky_interval_s,
                s.opensky_terms_accepted,
            )
        case "recording":
            return Recording(s.demo_file, make_forecaster(s))
        case "simulator":
            return Simulator(s.simulator_aircraft)


def make_forecaster(s: Settings) -> Forecaster | None:
    if not s.use_model or not s.model_file.exists():
        return None
    return Forecaster(Model(s.model_file))


def bank_angle(fix: Fix) -> float | None:
    """Tilt in degrees, right wing down is positive. Reported, or worked out from the turn."""
    if fix.ground:
        return None
    if fix.roll is not None:
        return fix.roll
    if fix.turn is None or fix.speed is None:
        return None
    # A level, balanced turn: tan(bank) = speed x turn rate / gravity.
    return max(-45.0, min(45.0, degrees(atan(fix.speed * radians(fix.turn) / 9.81))))


ROUTES = Flights()


def to_row(track: Track) -> dict:
    row = track.fix.model_dump(exclude_none=True, exclude={"roll", "turn", "squawk", "nac_p"})
    row["situation"] = situation(track.fix)
    if (bank := bank_angle(track.fix)) is not None:
        row["bank"] = round(bank, 1)
    if route := ROUTES.route(track.fix.callsign):
        row["route"] = route
    if track.path:
        row["path"] = track.path
    if track.notes:
        row["notes"] = track.notes
    return row


class Service:
    def __init__(
        self,
        settings: Settings,
        source: Source | None = None,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.settings = settings
        self.main = source or make_source(settings)
        self.current: Source = self.main
        self.clock = clock
        self.tracker = Tracker(settings.expire_s, settings.trail_points)
        self.accuracy = Accuracy()
        self.coverage = Coverage()
        self.delays = Delays()
        self.clock_fixer = ClockFixer()
        self.forecaster = None
        if self.main.mode != "simulated":
            self.forecaster = make_forecaster(settings)
        self.recorder = Recorder(settings.log_dir) if settings.write_log else None
        self.last_ok: float | None = None
        self.last_error: str | None = None
        self.failures = 0
        self.failing_since: float | None = None
        # When a used-up daily limit starts again
        self.back_at: float | None = None
        self.paused = False
        self.retry_s = 10.0  # Pause after an unexpected error
        self._viewers: set[asyncio.Queue[str | None]] = set()
        self._idle_since = clock()
        self._wake = asyncio.Event()

    # Data in

    def warm_start(self) -> None:
        """Rebuild accuracy, coverage and recent aircraft from the log after a restart."""
        if self.main.mode != "live":
            return
        now = self.clock()
        since = now - self.settings.warm_start_hours * 3600
        use_model_from = now - self.settings.model_warm_hours * 3600
        n = 0
        for raw in read_log(self.settings.log_dir, since):
            self.coverage.add(raw)
            batch = self.clock_fixer.fix(raw)
            fixes = sorted(batch.fixes, key=lambda f: f.t)
            paths = {}
            if self.forecaster and batch.t >= use_model_from:
                paths = self.forecaster.paths(fixes)
            for fix in fixes:
                self.accuracy.add(fix, paths.get(fix.hex))
                self.delays.add(fix)
            if self.clock() - batch.t < self.settings.expire_s:
                for fix in self.tracker.ingest(batch):
                    self.tracker.tracks[fix.hex].path = paths.get(fix.hex)
            n += 1
        self.accuracy.learn()
        self.tracker.expire(self.clock())
        log.info("warm_start batches=%d aircraft=%d", n, len(self.tracker.tracks))

    def handle(self, batch: Batch) -> None:
        if batch.reset:
            self.tracker.clear()
            self.clock_fixer = ClockFixer()
        if self.current.mode == "live":
            self.coverage.add(batch)
            if self.recorder:  # Saved exactly as received, before any correction
                try:
                    self.recorder.write(batch)
                except OSError as e:
                    log.error("could not write the log: %s", e)
        if self.current.mode != "simulated":
            before = self.clock_fixer.corrected
            batch = self.clock_fixer.fix(batch)
            if self.clock_fixer.corrected > before:
                log.info("corrected a reply with a wrong clock")
        fresh = self.tracker.ingest(batch)
        paths = self.forecaster.paths(fresh) if self.forecaster else {}
        for fix in fresh:
            self.tracker.tracks[fix.hex].path = paths.get(fix.hex)
        if self.current.mode != "recording":
            for fix in fresh:
                self.accuracy.add(fix, paths.get(fix.hex))
                self.delays.add(fix)
            self.accuracy.prune()
            self.delays.prune(self.clock())
        gone = self.tracker.expire(self.clock())
        fresh = [f for f in fresh if f.hex in self.tracker.tracks]
        self.last_ok = self.clock()
        if self.current is self.main:
            self.back_at = None
        self.last_error, self.failures, self.failing_since = None, 0, None
        if batch.reset:
            self._send(self.snapshot())
        else:
            rows = [to_row(self.tracker.tracks[f.hex]) for f in fresh]
            self._send(self._message("update", aircraft=rows, gone=gone))
        ages = [self.clock() - t.fix.t for t in self.tracker.tracks.values()]
        log.info(
            "poll ok source=%s got=%d fresh=%d tracked=%d mean_age_s=%.0f",
            self.current.name,
            len(batch.fixes),
            len(fresh),
            len(ages),
            sum(ages) / len(ages) if ages else 0,
        )

    def fail(self, error: SourceError) -> float:
        """Record a failure. Returns how long to wait before the next try."""
        self.failures += 1
        self.last_error = str(error)
        self.failing_since = self.failing_since or self.clock()
        wait = min(300.0, 10.0 * 2 ** (self.failures - 1))
        if error.used_up and error.retry_after_s:
            wait = error.retry_after_s + 5
            self.back_at = self.clock() + wait
        elif error.retry_after_s is not None:
            wait = min(3600.0, max(wait, error.retry_after_s))
        log.warning("poll failed (%s), next try in %.0f s", error, wait)
        return wait

    # Loop

    async def run(self) -> None:
        """Poll for ever. A bug in one reply must not end live data for everyone."""
        while True:
            try:
                await self._poll()
            except Exception:
                self.failures += 1
                self.last_error = "Something went wrong on the server. Trying again."
                log.exception("unexpected error in the poller")
                await asyncio.sleep(self.retry_s)

    async def _poll(self) -> None:
        next_live_try = 0.0
        while True:
            await self._wait_for_viewers()
            demo = self.current is not self.main
            if demo and self.clock() >= next_live_try:
                try:
                    batch = await self.main.next_batch()
                except SourceError as e:
                    if e.used_up and e.retry_after_s:
                        self.back_at = self.clock() + e.retry_after_s + 5
                    next_live_try = self.clock() + max(
                        self.settings.live_retry_s, e.retry_after_s or 0
                    )
                else:
                    log.info("live feed is back")
                    self.current = self.main
                    self.tracker.clear()
                    self.clock_fixer = ClockFixer()
                    self.handle(batch)
                    self._send(self.snapshot())
                    await self._sleep(self.current.delay_s())
                    continue
            try:
                self.handle(await self.current.next_batch())
                wait = self.current.delay_s()
            except SourceError as e:
                wait = self.fail(e)
                self._send(self._message("status"))
                if await self._start_demo(at_once=e.used_up):
                    next_live_try = self.clock() + max(self.settings.live_retry_s, wait)
                    wait = 0
            await self._sleep(wait)

    async def _start_demo(self, at_once: bool = False) -> bool:
        since = self.failing_since
        if self.current is not self.main or self.main.mode != "live" or since is None:
            return False
        if not at_once and self.clock() - since < self.settings.demo_after_s:
            return False
        # Measuring the recording takes seconds, on a small free server up to a minute. In a
        # thread, so that viewers and the health check are still answered.
        load = asyncio.create_task(
            asyncio.to_thread(Recording, self.settings.demo_file, self.forecaster)
        )
        while not (await asyncio.wait({load}, timeout=HEARTBEAT_S))[0]:
            self._send(self._message("status"))
        try:
            self.current = load.result()
        except SourceError:
            return False
        log.warning("live feed is down, playing the recording")
        return True

    async def _sleep(self, seconds: float) -> None:
        """Sleep, but send a heartbeat so viewers can tell a quiet feed from a dead link."""
        end = self.clock() + seconds
        while (left := end - self.clock()) > 0:
            await asyncio.sleep(min(left, HEARTBEAT_S))
            if left > HEARTBEAT_S:
                self._send(self._message("status", gone=self.tracker.expire(self.clock())))

    async def _wait_for_viewers(self) -> None:
        if self._viewers or self.settings.always_poll:
            return
        if self.clock() - self._idle_since < self.settings.idle_pause_s:
            return
        log.info("nobody is watching, polling paused")
        self.paused = True
        self._wake.clear()
        await self._wake.wait()
        self.paused = False
        self.tracker.expire(self.clock())
        log.info("viewer arrived, polling again")

    # Data out

    def meta(self) -> dict:
        src = self.current
        return {
            "mode": src.mode,
            "source": src.name,
            "attribution": src.attribution,
            "attribution_url": src.attribution_url,
            "recorded_at": getattr(src, "recorded_at", None),
            "last_ok": self.last_ok,
            "error": self.last_error,
            "back_at": self.back_at,
            "expire_s": self.settings.expire_s,
        }

    def _message(self, kind: str, **extra: object) -> str:
        body = {"type": kind, "now": self.clock(), "meta": self.meta(), **extra}
        if kind != "status":
            body["accuracy"] = self.current_accuracy.live()
        return json.dumps(body, separators=(",", ":"), allow_nan=False)

    @property
    def current_accuracy(self) -> Accuracy:
        source = self.current
        return source.accuracy if isinstance(source, Recording) else self.accuracy

    def snapshot(self) -> str:
        rows = [
            to_row(t) | {"trail": [p[:3] for p in t.trail]} for t in self.tracker.tracks.values()
        ]
        return self._message("snapshot", aircraft=rows)

    def _send(self, message: str) -> None:
        for q in list(self._viewers):
            try:
                q.put_nowait(message)
            except asyncio.QueueFull:
                # Too slow. End the stream; the browser reconnects and gets a new snapshot.
                self._viewers.discard(q)
                while not q.empty():
                    q.get_nowait()
                q.put_nowait(None)

    def end_streams(self) -> None:
        """Tell every viewer goodbye, so the server can stop without waiting for them."""
        for q in list(self._viewers):
            while not q.empty():
                q.get_nowait()
            q.put_nowait(None)

    async def stream(self) -> AsyncGenerator[str]:
        """Server-sent events for one viewer."""
        if self.full:
            # Several people arrived at once and took the last places. Ask to try again later.
            yield "retry: 30000\n\n"
            return
        q: asyncio.Queue[str | None] = asyncio.Queue(QUEUE_SIZE)
        self._viewers.add(q)
        self._wake.set()
        try:
            yield f"retry: 3000\ndata: {self.snapshot()}\n\n"
            while (message := await q.get()) is not None:
                yield f"data: {message}\n\n"
        finally:
            self._viewers.discard(q)
            self._idle_since = self.clock()

    @property
    def viewers(self) -> int:
        return len(self._viewers)

    @property
    def full(self) -> bool:
        return self.viewers >= self.settings.max_viewers

    def health(self) -> dict:
        return {
            "ok": self.paused or (self.last_ok is not None and self.failures < 5),
            "paused": self.paused,
            "viewers": self.viewers,
            "aircraft": len(self.tracker.tracks),
            "failures": self.failures,
            "clock_corrections": self.clock_fixer.corrected,
            "model": self.forecaster.model.trained_on if self.forecaster else None,
            "credits_left": getattr(self.main, "credits_left", None),
            **self.meta(),
        }

    async def close(self) -> None:
        with contextlib.suppress(Exception):
            await self.main.close()
