"""Clouds over India from EUMETSAT, fetched once an hour for everybody.

EUMETSAT's hourly pictures are free under CC BY 4.0. The more frequent ones are not, so only
pictures taken on the hour are used. Their server can take most of a minute, and one copy is
enough for all viewers, so ours fetches it and keeps it.
"""

import asyncio
import logging
import time
from collections.abc import Callable
from datetime import UTC, datetime

import httpx

log = logging.getLogger(__name__)

URL = "https://view.eumetsat.int/geoserver/wms"
LAYER = "msg_iodc:ir108"
# West, south, east, north in web map metres. The page needs the same corners.
BOX = (6_800_000, 0, 11_200_000, 4_600_000)
SIZE = (880, 920)
HOUR = 3600
# A picture is usually ready about a quarter of an hour after it was taken.
READY_S = 14 * 60
RETRY_S = 5 * 60
OLDEST_H = 4
MAX_BYTES = 3_000_000


class Clouds:
    def __init__(
        self, clock: Callable[[], float] = time.time, client: httpx.AsyncClient | None = None
    ) -> None:
        self._clock = clock
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(75, connect=10))
        self._task: asyncio.Task | None = None
        self._tried_at = -1e18
        self.taken_at: int | None = None
        self.picture = b""

    def _newest(self) -> int:
        """The latest full hour that should be ready."""
        return int((self._clock() - READY_S) // HOUR) * HOUR

    def look(self) -> dict:
        """What we have now. Starts a fetch in the background when there is something newer."""
        now = self._clock()
        busy = self._task is not None and not self._task.done()
        due = self.taken_at is None or self.taken_at < self._newest()
        if due and not busy and now - self._tried_at >= RETRY_S:
            self._tried_at = now
            self._task = asyncio.create_task(self._fetch())
            busy = True
        old = self.taken_at is not None and now - self.taken_at > OLDEST_H * HOUR
        return {"taken_at": None if old else self.taken_at, "loading": busy, "box": BOX}

    async def _fetch(self) -> None:
        for hour in (self._newest(), self._newest() - HOUR):
            if self.taken_at is not None and hour <= self.taken_at:
                return
            try:
                picture = await self._one(hour)
            except (httpx.HTTPError, ValueError) as e:
                log.warning("no cloud picture: %s", type(e).__name__ if not str(e) else e)
                continue
            self.taken_at, self.picture = hour, picture
            return

    async def _one(self, hour: int) -> bytes:
        answer = await self._client.get(
            URL,
            params={
                "service": "WMS",
                "version": "1.3.0",
                "request": "GetMap",
                "layers": LAYER,
                "styles": "",
                "format": "image/jpeg",
                "crs": "EPSG:3857",
                "bbox": ",".join(map(str, BOX)),
                "width": SIZE[0],
                "height": SIZE[1],
                "time": f"{datetime.fromtimestamp(hour, UTC):%Y-%m-%dT%H:%M:%S}.000Z",
            },
        )
        answer.raise_for_status()
        # A WMS reports its errors as XML with a normal status.
        if not answer.content.startswith(b"\xff\xd8\xff") or len(answer.content) > MAX_BYTES:
            raise ValueError("EUMETSAT did not send a picture")
        return answer.content

    async def close(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        await self._client.aclose()
