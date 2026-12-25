"""NASA's night lights and Blue Marble, kept on our own disk.

NASA marks these pictures "do not store", so a browser fetches them again on every zoom, and one
can take three seconds. They have not changed for years. So our server asks for each once, keeps
it, and lets browsers keep it too.
"""

import asyncio
import contextlib
import logging
import math
import os
import time
from collections.abc import Callable
from pathlib import Path

import httpx

log = logging.getLogger(__name__)

HOST = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best"
# Name: address, file ending, media type, first bytes of a real picture, finest zoom
LAYERS = {
    "lights": (
        HOST + "/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png",
        "png", "image/png", b"\x89PNG", 8,
    ),
    "earth": (
        HOST
        + "/BlueMarble_ShadedRelief_Bathymetry/default"
        + "/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg",
        "jpg", "image/jpeg", b"\xff\xd8\xff", 8,
    ),
}  # fmt: skip
# The map cannot leave this box: west, south, east, north. A little more, for the edges.
BOX = (38.0, -20.0, 128.0, 56.0)
INDIA = (67.0, 6.0, 98.0, 36.0)
MAX_BYTES = 1_000_000
AT_ONCE = 6
REST_S = 60.0
DISK_S = 3.0


def tiles(box: tuple[float, float, float, float], z: int) -> tuple[range, range]:
    """Columns and rows of map tiles that touch this box."""
    west, south, east, north = box
    n = 2**z

    def column(lon: float) -> int:
        return min(n - 1, max(0, int((lon + 180) / 360 * n)))

    def row(lat: float) -> int:
        return min(
            n - 1, max(0, int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n))
        )

    return range(column(west), column(east) + 1), range(row(north), row(south) + 1)


class Pictures:
    def __init__(
        self,
        folder: Path,
        client: httpx.AsyncClient | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.folder = folder
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(30, connect=8))
        self._clock = clock
        self._gate = asyncio.Semaphore(AT_ONCE)
        self._busy: dict[tuple[str, int, int, int], asyncio.Task[bytes | None]] = {}
        self._failures = 0
        self._rest_until = -1e18
        self._warm: asyncio.Task[None] | None = None

    @staticmethod
    def allowed(layer: str, z: int, x: int, y: int) -> bool:
        """Only what the map can show, so nobody can use us to copy the world."""
        if layer not in LAYERS or not 0 <= z <= LAYERS[layer][4]:
            return False
        columns, rows = tiles(BOX, z)
        return x in columns and y in rows

    async def get(self, layer: str, z: int, x: int, y: int) -> bytes | None:
        """The picture, or None when it cannot be had now. Many asking at once cost one request."""
        path = self.folder / layer / str(z) / f"{x}_{y}.{LAYERS[layer][1]}"
        # A damaged file is fetched again. So is one the disk does not hand over in time, as when
        # iCloud has moved it off the computer.
        with contextlib.suppress(OSError, TimeoutError):
            async with asyncio.timeout(DISK_S):
                kept = await asyncio.to_thread(path.read_bytes)
            if kept.startswith(LAYERS[layer][3]):
                return kept
        key = (layer, z, x, y)
        task = self._busy.get(key)
        if task is None:
            task = self._busy[key] = asyncio.create_task(self._fetch(key, path))
            task.add_done_callback(lambda _: self._busy.pop(key, None))
        # A viewer who leaves must not stop the download for the others.
        return await asyncio.shield(task)

    async def _fetch(self, key: tuple[str, int, int, int], path: Path) -> bytes | None:
        layer, z, x, y = key
        async with self._gate:
            if self._clock() < self._rest_until:
                return None
            try:
                answer = await self._client.get(LAYERS[layer][0].format(z=z, x=x, y=y))
                answer.raise_for_status()
                body = answer.content
                if not body.startswith(LAYERS[layer][3]) or len(body) > MAX_BYTES:
                    raise ValueError("NASA did not send a picture")
            except (httpx.HTTPError, ValueError) as e:
                self._failures += 1
                if self._failures >= 5:
                    self._failures = 0
                    self._rest_until = self._clock() + REST_S
                    log.warning("NASA pictures are not coming (%s). Resting.", type(e).__name__)
                return None
        self._failures = 0
        # A full disk is no reason to show nothing.
        with contextlib.suppress(OSError):
            await asyncio.to_thread(self._keep, path, body)
        return body

    @staticmethod
    def _keep(path: Path, body: bytes) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        half = path.with_suffix(f".{os.getpid()}.part")
        half.write_bytes(body)
        half.replace(path)

    def warm(self) -> None:
        """Fetch India in the background, coarse to fine, so the first zoom is quick too."""
        if self._warm is None:
            self._warm = asyncio.create_task(self._fill())

    async def _fill(self) -> None:
        for layer, box, deepest in (("lights", INDIA, 8), ("earth", INDIA, 6)):
            for z in range(3, deepest + 1):
                columns, rows = tiles(box, z)
                for y in rows:
                    # A few at a time, so that viewers' own requests are not held up.
                    for i in range(0, len(columns), 3):
                        got = await asyncio.gather(
                            *(self.get(layer, z, x, y) for x in columns[i : i + 3])
                        )
                        if None in got:
                            await asyncio.sleep(5)

    async def close(self) -> None:
        jobs = [t for t in (self._warm, *self._busy.values()) if t]
        for t in jobs:
            t.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
        await self._client.aclose()
