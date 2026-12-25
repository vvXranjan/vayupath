"""Plays a saved recording as if it were happening now, and loops."""

import time
from pathlib import Path

from vayupath.accuracy import measure
from vayupath.forecast import Forecaster
from vayupath.models import Batch
from vayupath.recorder import read_file
from vayupath.sources.base import SourceError


class Recording:
    name = "Recording"
    mode = "recording"
    attribution = "Recorded aircraft data from adsb.lol, ODbL 1.0"
    attribution_url = "https://www.adsb.lol"

    def __init__(self, path: Path, forecaster: Forecaster | None = None) -> None:
        self._batches = sorted(read_file(path), key=lambda b: b.t) if path.exists() else []
        if len(self._batches) < 2:
            raise SourceError(f"No usable recording at {path}")
        self._i = 0
        self._offset = 0.0
        # The recording holds real positions, so its error can be measured up front.
        self.accuracy = measure(self._batches, forecaster)

    @property
    def recorded_at(self) -> float:
        return self._batches[0].t

    def delay_s(self) -> float:
        if self._i >= len(self._batches):
            return 1.0
        return max(0.0, self._batches[self._i].t + self._offset - time.time())

    async def next_batch(self) -> Batch:
        restart = self._i in (0, len(self._batches))
        if restart:
            self._i = 0
            self._offset = time.time() - self._batches[0].t
        b = self._batches[self._i]
        self._i += 1
        shift = self._offset
        fixes = [f.model_copy(update={"t": f.t + shift, "seen": f.seen + shift}) for f in b.fixes]
        return Batch(t=b.t + shift, fixes=fixes, area=b.area, reset=restart)

    async def close(self) -> None:
        return None
