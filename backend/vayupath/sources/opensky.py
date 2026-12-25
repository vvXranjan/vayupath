"""OpenSky Network. Needs a written licence before it may power a live product."""

import logging
import time
from typing import Any

import httpx
from pydantic import ValidationError

from vayupath.geo import LAT_MAX, LAT_MIN, LON_MAX, LON_MIN
from vayupath.models import Batch, Fix
from vayupath.sources.base import SourceError, number, retry_after, squawk, text, within

log = logging.getLogger(__name__)

TOKEN_URL = (
    "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token"
)
STATES_URL = "https://opensky-network.org/api/states/all"
BOX = {"lamin": LAT_MIN, "lomin": LON_MIN, "lamax": LAT_MAX, "lomax": LON_MAX}


def parse_state(row: list[Any]) -> Fix | None:
    """Turn one state vector into a Fix. Returns None if it has no usable position."""
    if not isinstance(row, list) or len(row) < 14 or not isinstance(row[0], str):
        return None
    t, seen = within(row[3], 1, 1e11), within(row[4], 1, 1e11)
    lon, lat = number(row[5]), number(row[6])
    if t is None or lat is None or lon is None:
        return None
    ground = row[8] is True
    baro, geo = within(row[7], -600, 30_000), within(row[13], -600, 30_000)
    alt, alt_src = (geo, "geo") if geo is not None else (baro, "baro")
    if ground or alt is None:
        alt = alt_src = None
    try:
        return Fix(
            hex=row[0].lower(),
            t=t,
            seen=seen if seen is not None else t,
            lat=lat,
            lon=lon,
            callsign=text(row[1]),
            ground=ground,
            alt=alt,
            alt_src=alt_src,
            speed=within(row[9], 0, 1000),
            track=within(row[10], 0, 360),
            vrate=None if ground else within(row[11], -150, 150),
            squawk=squawk(row[14]) if len(row) > 14 else None,
        )
    except ValidationError:
        return None


class OpenSky:
    name = "OpenSky Network"
    mode = "live"
    attribution = "Aircraft data from The OpenSky Network"
    attribution_url = "https://opensky-network.org"

    def __init__(
        self,
        client_id: str,
        client_secret: str,
        interval_s: float,
        terms_accepted: bool,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        if not terms_accepted:
            raise ValueError(
                "OpenSky needs a written licence for live products. Read "
                "https://opensky-network.org/about/terms-of-use and then set "
                "VAYU_OPENSKY_TERMS_ACCEPTED=true."
            )
        if not client_id or not client_secret:
            raise ValueError("Set VAYU_OPENSKY_CLIENT_ID and VAYU_OPENSKY_CLIENT_SECRET.")
        self._id, self._secret = client_id, client_secret
        self.interval_s = interval_s
        self.credits_left: int | None = None
        self._token, self._token_until = "", 0.0
        self._http = client or httpx.AsyncClient(timeout=20)

    def delay_s(self) -> float:
        return self.interval_s

    async def _get_token(self) -> str:
        if self._token and time.monotonic() < self._token_until:
            return self._token
        try:
            res = await self._http.post(
                TOKEN_URL,
                data={
                    "grant_type": "client_credentials",
                    "client_id": self._id,
                    "client_secret": self._secret,
                },
            )
            res.raise_for_status()
            body = res.json()
            self._token = body["access_token"]
            lifetime = float(body.get("expires_in", 1800))
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as e:
            raise SourceError(f"OpenSky sign-in failed ({type(e).__name__})") from e
        self._token_until = time.monotonic() + max(30.0, lifetime - 120)
        return self._token

    async def _request(self) -> httpx.Response:
        token = await self._get_token()
        try:
            return await self._http.get(
                STATES_URL, params=BOX, headers={"Authorization": f"Bearer {token}"}
            )
        except httpx.HTTPError as e:
            raise SourceError(f"OpenSky could not be reached ({type(e).__name__})") from e

    async def next_batch(self) -> Batch:
        res = await self._request()
        if res.status_code == 401:  # Token ended early. Get a new one and try once more.
            self._token = ""
            res = await self._request()
        left = retry_after(res.headers, "X-Rate-Limit-Remaining")
        if left is not None:
            self.credits_left = int(left)
            log.info("opensky credits_left=%d", self.credits_left)
        if res.status_code != 200:
            raise SourceError(
                f"OpenSky answered HTTP {res.status_code}",
                retry_after(res.headers, "X-Rate-Limit-Retry-After-Seconds", "Retry-After"),
            )
        try:
            body = res.json()
            t = float(body["time"])
        except (ValueError, KeyError, TypeError) as e:
            raise SourceError("OpenSky sent a reply in an unknown format") from e
        fixes = [f for row in body.get("states") or [] if (f := parse_state(row))]
        return Batch(t=t, fixes=fixes)

    async def close(self) -> None:
        await self._http.aclose()
