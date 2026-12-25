"""Weather reports from airports, as pilots get them (METAR), from the US weather service.

India's airports send one every half hour, some only while they are open. The service needs no
key. Our server asks once every ten minutes at most, for all viewers together.
"""

import asyncio
import logging
import math
import re
import time
from collections.abc import Callable
from typing import Any

import httpx

log = logging.getLogger(__name__)

URL = "https://aviationweather.gov/api/data/metar"
BOX = "6,67,37,98"  # South, west, north, east
AGAIN_S = 600.0
RETRY_S = 120.0
# An older report says nothing about now.
OLDEST_S = 2 * 3600
MAX_BYTES = 3_000_000
COVERS = {"FEW", "SCT", "BKN", "OVC"}
STATION = re.compile(r"^[A-Z][A-Z0-9]{3}$")
FAR_M = 10_000  # Reports say "10 km or more" and no further


def _number(value: Any, low: float, high: float) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    return float(value) if low <= value <= high else None


def visibility(raw: str, miles: Any) -> int | None:
    """Metres. The report itself is in metres, the ready-made field in rounded miles."""
    for word in raw.split()[2:]:
        if word in ("CAVOK", "9999"):
            return FAR_M
        if word in ("NOSIG", "BECMG", "TEMPO", "RMK"):
            break  # From here on it is a forecast
        if re.fullmatch(r"\d{4}(NDV)?", word):
            return min(FAR_M, int(word[:4]))
    if isinstance(miles, str):
        miles = float(miles[:-1]) if re.fullmatch(r"\d+(\.\d+)?\+", miles) else None
    got = _number(miles, 0, 100)
    return None if got is None else min(FAR_M, round(got * 1609.344 / 50) * 50)


def read_report(row: Any) -> dict | None:
    """One report in the shape the page wants, or None when it cannot be used."""
    if not isinstance(row, dict):
        return None
    station, raw = row.get("icaoId"), row.get("rawOb")
    lat, lon = _number(row.get("lat"), -90, 90), _number(row.get("lon"), -180, 180)
    at = _number(row.get("obsTime"), 1e9, 1e10)
    if not isinstance(station, str) or not STATION.match(station) or None in (lat, lon, at):
        return None
    raw = raw if isinstance(raw, str) else ""
    layers = []
    for c in row.get("clouds") if isinstance(row.get("clouds"), list) else []:
        base = _number(c.get("base"), 0, 60_000) if isinstance(c, dict) else None
        if base is not None and c.get("cover") in COVERS:
            layers.append([c["cover"], round(base)])
    words = row.get("wxString")
    speed = _number(row.get("wspd"), 0, 200)
    return {
        "station": station,
        "lat": lat,
        "lon": lon,
        "at": int(at),
        "visibility": visibility(raw, row.get("visib")),
        # "VRB" means that the wind has no steady direction.
        "wind_from": _number(row.get("wdir"), 0, 360) if speed else None,
        "wind_knots": speed,
        "gust_knots": _number(row.get("wgst"), 0, 250),
        "temp": _number(row.get("temp"), -60, 60),
        "clouds": layers,
        # Fog so thick that the sky cannot be seen
        "hidden_sky": row.get("cover") == "OVX" or " VV" in raw,
        "weather": words[:40] if isinstance(words, str) else "",
        "raw": raw[:200],
    }


class AirportWeather:
    def __init__(
        self, clock: Callable[[], float] = time.time, client: httpx.AsyncClient | None = None
    ) -> None:
        self._clock = clock
        self._client = client or httpx.AsyncClient(
            timeout=httpx.Timeout(20, connect=8),
            headers={"User-Agent": "VayuPath/0.1 (non-commercial portfolio project)"},
        )
        self._task: asyncio.Task | None = None
        self._next = -1e18
        self._reports: dict[str, dict] = {}

    def look(self) -> dict:
        """What we have now. Starts a fetch in the background when it is time for one."""
        now = self._clock()
        busy = self._task is not None and not self._task.done()
        if not busy and now >= self._next:
            self._next = now + RETRY_S
            self._task = asyncio.create_task(self._fetch())
            busy = True
        fresh = [r for r in self._reports.values() if -600 < now - r["at"] < OLDEST_S]
        return {"reports": fresh, "loading": busy and not fresh}

    async def _fetch(self) -> None:
        try:
            answer = await self._client.get(
                URL, params={"bbox": BOX, "format": "json", "hours": "2"}
            )
            answer.raise_for_status()
            # With nothing to report the service answers 204 and no body.
            rows = answer.json() if answer.content else []
            if len(answer.content) > MAX_BYTES or not isinstance(rows, list):
                raise ValueError("unexpected answer")
        except (httpx.HTTPError, ValueError) as e:
            log.warning("no airport weather: %s", type(e).__name__)
            return
        for row in rows:
            report = read_report(row)
            if report and report["at"] >= self._reports.get(report["station"], report)["at"]:
                self._reports[report["station"]] = report
        now = self._clock()
        self._reports = {k: r for k, r in self._reports.items() if now - r["at"] < OLDEST_S}
        self._next = now + AGAIN_S

    async def close(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        await self._client.aclose()
