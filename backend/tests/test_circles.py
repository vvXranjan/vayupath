import json
from pathlib import Path

import httpx
import pytest

from vayupath.geo import NM, distance_m
from vayupath.sources.base import SourceError
from vayupath.sources.circles import (
    CIRCLES,
    RADIUS_NM,
    AdsbFi,
    AdsbLol,
    parse_aircraft,
    parse_response,
)

BODY = json.loads((Path(__file__).parent / "fixtures" / "adsblol_bengaluru.json").read_text())
AIRPORTS = {
    "Srinagar": (33.99, 74.77), "Leh": (34.14, 77.55), "Amritsar": (31.71, 74.80),
    "Jaisalmer": (26.89, 70.86), "Bhuj": (23.29, 69.67), "Mumbai": (19.09, 72.87),
    "Goa": (15.38, 73.83), "Thiruvananthapuram": (8.48, 76.92), "Chennai": (12.99, 80.17),
    "Visakhapatnam": (17.72, 83.22), "Bhubaneswar": (20.24, 85.82), "Kolkata": (22.65, 88.45),
    "Bagdogra": (26.68, 88.33), "Dibrugarh": (27.48, 95.02), "Imphal": (24.76, 93.90),
    "Agartala": (23.89, 91.24), "Patna": (25.59, 85.09), "Bhopal": (23.29, 77.34),
    "Raipur": (21.18, 81.74), "Port Blair": (11.64, 92.73), "Agatti": (10.82, 72.18),
    "Dehradun": (30.19, 78.18), "Jaipur": (26.82, 75.81), "Pune": (18.58, 73.92),
}  # fmt: skip


def source(handler) -> AdsbLol:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="https://x")
    return AdsbLol(5, client)


def test_parses_real_aircraft():
    now, fixes = parse_response(BODY)
    a = {f.hex: f for f in fixes}["801650"]
    assert (a.callsign, a.reg, a.type, a.ground) == ("AXB494", "VT-BXS", "B38M", False)
    assert a.t == pytest.approx(now - 0.331)
    assert a.alt == pytest.approx(37775 * 0.3048)
    assert a.alt_src == "geo"
    assert a.speed == pytest.approx(245.39, abs=0.01)
    assert a.vrate == pytest.approx(-928 * 0.3048 / 60)


def test_ground_aircraft_has_no_altitude_and_uses_heading():
    g = {f.hex: f for f in parse_response(BODY)[1]}["801619"]
    assert g.ground and g.alt is None and g.alt_src is None and g.vrate is None
    assert g.track == pytest.approx(300.94)


def test_falls_back_to_pressure_altitude():
    f = parse_aircraft({"hex": "801650", "lat": 1, "lon": 2, "seen_pos": 0, "alt_baro": 1000}, 100)
    assert f.alt_src == "baro" and f.alt == pytest.approx(304.8)


@pytest.mark.parametrize(
    "bad",
    [
        {},
        {"hex": "801650"},
        {"hex": "801650", "lat": None, "lon": 77, "seen_pos": 1},
        {"hex": "801650", "lat": 95, "lon": 77, "seen_pos": 1},
        {"hex": "801650", "lat": float("nan"), "lon": 77, "seen_pos": 1},
        {"hex": "<script>", "lat": 20, "lon": 77, "seen_pos": 1},
        {"hex": 5, "lat": 20, "lon": 77, "seen_pos": 1},
    ],
)
def test_drops_unusable_rows(bad):
    assert parse_aircraft(bad, 100) is None


@pytest.mark.parametrize("body", [None, [], {}, {"now": "x", "ac": []}, {"now": 1, "ac": None}])
def test_unknown_reply_is_an_error(body):
    with pytest.raises(SourceError):
        parse_response(body)


@pytest.mark.parametrize("name", AIRPORTS)
def test_circles_cover_india(name):
    lat, lon = AIRPORTS[name]
    assert any(distance_m(lat, lon, a, b) < RADIUS_NM * NM for _, a, b in CIRCLES)


async def test_rate_limit_reports_the_wait():
    s = source(lambda r: httpx.Response(429, headers={"Retry-After": "42"}))
    with pytest.raises(SourceError) as e:
        await s.next_batch()
    assert e.value.retry_after_s == 42


async def test_daily_limit_is_told_apart_from_a_short_one():
    # Headers as adsb.lol really sent them on 24 December 2026.
    day = {"x-ratelimit-limit": "500, 500;w=86400", "x-ratelimit-remaining": "0",
           "x-ratelimit-reset": "34535"}  # fmt: skip
    s = source(lambda r: httpx.Response(429, headers=day))
    with pytest.raises(SourceError) as e:
        await s.next_batch()
    assert e.value.used_up and e.value.retry_after_s == 34535 and s.credits_left == 0
    s = source(lambda r: httpx.Response(429, headers=day | {"x-ratelimit-reset": "40"}))
    with pytest.raises(SourceError) as e:
        await s.next_batch()
    assert not e.value.used_up and e.value.retry_after_s == 40


async def test_adsbfi_uses_its_own_address():
    paths = []

    def handler(request):
        paths.append(request.url.path)
        return httpx.Response(200, json=BODY)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="https://x")
    batch = await AdsbFi(4, client).next_batch()
    assert paths == ["/api/v3/lat/13.0/lon/77.7/dist/250"] and len(batch.fixes) == 3


async def test_visits_every_circle_even_after_errors():
    paths = []

    def handler(request):
        paths.append(request.url.path)
        return httpx.Response(500)

    s = source(handler)
    for _ in CIRCLES:
        with pytest.raises(SourceError):
            await s.next_batch()
    assert len(set(paths)) == len(CIRCLES)


async def test_quiet_circles_are_checked_every_third_sweep():
    paths = []

    def handler(request):
        paths.append(request.url.path)
        busy = "/lat/13.0/" in request.url.path
        return httpx.Response(200, json=BODY if busy else {"now": BODY["now"], "ac": []})

    s = source(handler)
    for _ in range(len(CIRCLES) + 2 + len(CIRCLES)):
        await s.next_batch()
    # Full sweep, two sweeps with only the busy circle, then a full sweep again.
    first = paths[0]
    assert [i for i, p in enumerate(paths) if p == first] == [0, 13, 14, 15]
    assert len(set(paths[15:28])) == len(CIRCLES)


async def test_waiting_time_includes_the_request():
    s = source(lambda r: httpx.Response(200, json=BODY))
    await s.next_batch()
    assert 4.5 < s.delay_s() <= 5
    s._started -= 3
    assert 1.5 < s.delay_s() <= 2
    s._started -= 60
    assert s.delay_s() == 1


async def test_network_error_is_a_source_error():
    def handler(request):
        raise httpx.ConnectTimeout("slow")

    with pytest.raises(SourceError):
        await source(handler).next_batch()


async def test_corrects_a_wrong_feed_clock():
    s = source(lambda r: httpx.Response(200, json=BODY))
    import time

    batch = await s.next_batch()
    assert batch.t == pytest.approx(time.time(), abs=5)


def test_autopilot_settings_are_kept_when_sent() -> None:
    row = {"hex": "800abc", "lat": 20, "lon": 78, "seen_pos": 0, "alt_geom": 30000}
    fix = parse_aircraft({**row, "nav_altitude_mcp": 36000, "nav_heading": 104.1}, 100.0)
    assert fix and fix.set_alt == pytest.approx(10972.8) and fix.set_heading == 104.1
    for odd in ({}, {"nav_altitude_mcp": 0}, {"nav_altitude_mcp": "x", "nav_heading": 999}):
        fix = parse_aircraft({**row, **odd}, 100.0)
        assert fix and fix.set_alt is None and fix.set_heading is None
