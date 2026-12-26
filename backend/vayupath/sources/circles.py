"""adsb.lol and adsb.fi. Both answer one circle at a time in the same format.

adsb.lol: open data under ODbL 1.0, so it is the source for the public site. Its reply
headers allowed 500 requests a day when we measured on 24 December 2026, and it refused more
than about 10 a minute.
adsb.fi: personal, non-commercial use, at most 1 request a second. Fine on your own
computer. Ask them before using it for a public site.
"""

import time
from typing import Any

import httpx
from pydantic import ValidationError

from vayupath.geo import FT, KT, NM, in_box
from vayupath.models import Batch, Fix
from vayupath.sources.base import SourceError, number, retry_after, squawk, text, within

RADIUS_NM = 250  # Largest circle the API accepts

# Circles that together cover India. tests/test_adsblol.py checks this against airports.
# Busiest first, from the first live run, so a new viewer sees most aircraft quickly.
CIRCLES: tuple[tuple[str, float, float], ...] = (
    ("Bengaluru", 13.0, 77.7),
    ("Hyderabad", 17.2, 79.0),
    ("Kolkata", 22.8, 87.8),
    ("Lucknow", 26.4, 82.0),
    ("Visakhapatnam", 17.8, 83.8),
    ("Kochi", 9.8, 75.2),
    ("Nagpur", 21.4, 79.4),
    ("Mumbai", 18.8, 73.2),
    ("Delhi", 28.6, 77.1),
    ("Guwahati", 26.3, 93.0),
    ("Ahmedabad", 23.2, 71.8),
    ("Leh", 33.6, 76.5),
    ("Port Blair", 10.6, 92.9),
)
# A circle with this few aircraft is checked only on every third sweep.
QUIET_COUNT = 2
QUIET_SKIPS = 2
# A refusal longer than this is a daily limit, not a short pause.
LONG_WAIT_S = 600.0
# Wider than anything that flies. Outside this the number is broken.
FEET = (-2_000, 100_000)
RATES = (-30_000, 30_000)  # Feet a minute


def parse_aircraft(raw: dict[str, Any], now_s: float) -> Fix | None:
    """Turn one readsb record into a Fix. Returns None if it has no usable position."""
    lat, lon = number(raw.get("lat")), number(raw.get("lon"))
    seen_pos = within(raw.get("seen_pos"), 0, 86_400)
    if lat is None or lon is None or seen_pos is None or not isinstance(raw.get("hex"), str):
        return None

    ground = raw.get("alt_baro") == "ground"
    geo, baro = within(raw.get("alt_geom"), *FEET), within(raw.get("alt_baro"), *FEET)
    alt, alt_src = (geo, "geo") if geo is not None else (baro, "baro")
    if ground or alt is None:
        alt = alt_src = None

    speed = within(raw.get("gs"), 0, 2000)
    # On the ground some aircraft send heading but no track.
    track = within(raw.get("track"), 0, 360)
    if track is None and ground:
        track = within(raw.get("true_heading"), 0, 360)
    rate = within(raw.get("geom_rate"), *RATES)
    if rate is None:
        rate = within(raw.get("baro_rate"), *RATES)
    set_alt = within(raw.get("nav_altitude_mcp"), 0, 60_000)
    nic, nac_p = within(raw.get("nic"), 0, 15), within(raw.get("nac_p"), 0, 15)

    try:
        return Fix(
            hex=raw["hex"].lower(),
            t=now_s - seen_pos,
            seen=now_s - (within(raw.get("seen"), 0, 86_400) or 0.0),
            lat=lat,
            lon=lon,
            callsign=text(raw.get("flight")),
            reg=text(raw.get("r")),
            type=text(raw.get("t")),
            ground=ground,
            alt=None if alt is None else alt * FT,
            alt_src=alt_src,
            speed=None if speed is None else speed * KT,
            track=track,
            vrate=None if rate is None or ground else rate * FT / 60,
            turn=within(raw.get("track_rate"), -30, 30),
            roll=within(raw.get("roll"), -80, 80),
            # Some aircraft send 0 when nothing is set.
            set_alt=set_alt * FT if set_alt else None,
            set_heading=within(raw.get("nav_heading"), 0, 360),
            squawk=squawk(raw.get("squawk")),
            nic=None if nic is None else int(nic),
            nac_p=None if nac_p is None else int(nac_p),
        )
    except ValidationError:
        return None


def parse_response(body: Any) -> tuple[float, list[Fix]]:
    now_ms = number(body.get("now")) if isinstance(body, dict) else None
    rows = body.get("ac") if isinstance(body, dict) else None
    if now_ms is None or not 1e12 < now_ms < 1e13 or not isinstance(rows, list):
        raise SourceError("The feed sent a reply in an unknown format")
    now_s = now_ms / 1000
    fixes = [f for r in rows if isinstance(r, dict) and (f := parse_aircraft(r, now_s))]
    return now_s, [f for f in fixes if in_box(f.lat, f.lon)]


class Circles:
    """Visits the circles in turn. Subclasses say where to ask."""

    name = ""
    mode = "live"
    attribution = ""
    attribution_url = ""
    base_url = ""
    path = ""

    def __init__(self, interval_s: float, client: httpx.AsyncClient | None = None) -> None:
        self.interval_s = interval_s
        # Requests left today, when the source tells us. None means it does not say.
        self.credits_left: int | None = None
        self._next = 0
        self._skips = [0] * len(CIRCLES)
        self._started = 0.0
        self._http = client or httpx.AsyncClient(
            base_url=self.base_url,
            timeout=15,
            headers={"User-Agent": "VayuPath/0.1 (non-commercial portfolio project)"},
        )

    def delay_s(self) -> float:
        """Keep request starts evenly spaced, however long the last answer took."""
        return max(1.0, self.interval_s - (time.monotonic() - self._started))

    def _take_turn(self) -> int:
        """Pick the next circle. A failed request still moves on, so none can block the rest."""
        while True:
            i, self._next = self._next, (self._next + 1) % len(CIRCLES)
            if self._skips[i] == 0:
                return i
            self._skips[i] -= 1

    def _refused(self, res: httpx.Response) -> SourceError:
        wait = retry_after(res.headers, "Retry-After", "X-RateLimit-Reset")
        if res.status_code == 429 and wait is not None and wait > LONG_WAIT_S:
            return SourceError(f"{self.name}'s daily limit is used up", wait, used_up=True)
        return SourceError(f"{self.name} answered HTTP {res.status_code}", wait)

    async def next_batch(self) -> Batch:
        turn = self._take_turn()
        _, lat, lon = CIRCLES[turn]
        self._started = time.monotonic()
        try:
            res = await self._http.get(self.path.format(lat=lat, lon=lon, dist=RADIUS_NM))
        except httpx.HTTPError as e:
            raise SourceError(f"{self.name} could not be reached ({type(e).__name__})") from e
        left = retry_after(res.headers, "X-RateLimit-Remaining")
        if left is not None:
            self.credits_left = int(left)
        if res.status_code != 200:
            raise self._refused(res)
        try:
            body = res.json()
        except ValueError as e:
            raise SourceError(f"{self.name} sent a reply that is not JSON") from e
        now_s, fixes = parse_response(body)
        self._skips[turn] = QUIET_SKIPS if len(fixes) <= QUIET_COUNT else 0
        # Fix times come from the feed's clock. Shift them if it disagrees with ours.
        shift = time.time() - now_s
        if abs(shift) > 5:
            fixes = [f.model_copy(update={"t": f.t + shift, "seen": f.seen + shift}) for f in fixes]
            now_s += shift
        return Batch(t=now_s, fixes=fixes, area=(lat, lon, RADIUS_NM * NM))

    async def close(self) -> None:
        await self._http.aclose()


class AdsbLol(Circles):
    name = "adsb.lol"
    attribution = "Aircraft data from adsb.lol, ODbL 1.0"
    attribution_url = "https://www.adsb.lol"
    base_url = "https://api.adsb.lol"
    path = "/v2/lat/{lat}/lon/{lon}/dist/{dist}"


class AdsbFi(Circles):
    name = "adsb.fi"
    attribution = "Aircraft data from adsb.fi"
    attribution_url = "https://adsb.fi"
    base_url = "https://opendata.adsb.fi"
    path = "/api/v3/lat/{lat}/lon/{lon}/dist/{dist}"
