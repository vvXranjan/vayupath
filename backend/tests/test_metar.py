"""Airport weather. The fixture is a real answer from 25 December 2026. Nothing is sent out."""

import asyncio
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from vayupath.app import create_app
from vayupath.config import Settings
from vayupath.metar import AGAIN_S, OLDEST_S, RETRY_S, AirportWeather, read_report, visibility

ROWS = json.loads((Path(__file__).parents[2] / "shared" / "metar_india.json").read_text())
NOW = 1_798_215_000.0


class Service:
    def __init__(self, *answers) -> None:
        self.answers, self.asked = list(answers), 0

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked += 1
        answer = self.answers.pop(0) if self.answers else httpx.Response(200, json=ROWS)
        if isinstance(answer, Exception):
            raise answer
        return answer


def make(server: Service, now: list[float]) -> AirportWeather:
    client = httpx.AsyncClient(transport=httpx.MockTransport(server))
    return AirportWeather(clock=lambda: now[0], client=client)


async def settle(w: AirportWeather) -> None:
    if w._task:
        await asyncio.gather(w._task, return_exceptions=True)


async def test_the_newest_report_of_each_airport():
    server, now = Service(), [NOW]
    w = make(server, now)
    assert w.look() == {"reports": [], "loading": True}
    for _ in range(40):
        w.look()
    await settle(w)
    got = {r["station"]: r for r in w.look()["reports"]}
    assert set(got) == {"VIDP", "VOCI", "VIAR", "VILK", "VISR"} and server.asked == 1
    delhi = got["VIDP"]
    assert (delhi["at"], delhi["visibility"], delhi["wind_from"]) == (1_798_214_400, 2100, 120)
    assert got["VOCI"]["wind_from"] is None and got["VOCI"]["wind_knots"] == 2
    assert got["VISR"]["visibility"] == 400 and got["VISR"]["hidden_sky"]
    assert got["VIAR"]["clouds"][-1] == ["BKN", 9000]
    assert got["VILK"]["visibility"] == 1600  # Not the 1500 of the forecast


async def test_asks_every_ten_minutes_and_drops_old_reports():
    server, now = Service(), [NOW]
    w = make(server, now)
    w.look()
    await settle(w)
    now[0] += AGAIN_S - 1
    w.look()
    await settle(w)
    assert server.asked == 1
    server.answers = [httpx.Response(200, json=[]), httpx.Response(204)]
    for _ in range(2):
        now[0] += AGAIN_S + 1
        w.look()
        await settle(w)
    assert server.asked == 3 and w.look()["reports"]
    now[0] = NOW + OLDEST_S + 3600
    assert w.look()["reports"] == []


@pytest.mark.parametrize(
    "bad",
    [
        httpx.Response(500),
        httpx.Response(429),
        httpx.Response(200, content=b"<html>"),
        httpx.Response(200, json={"error": "x"}),
        httpx.ConnectError("no"),
        httpx.ReadTimeout("slow"),
    ],
)
async def test_a_failure_keeps_the_last_reports(bad):
    server, now = Service(), [NOW]
    w = make(server, now)
    w.look()
    await settle(w)
    server.answers = [bad]
    now[0] += AGAIN_S + 1
    w.look()
    await settle(w)
    assert len(w.look()["reports"]) == 5
    asked = server.asked
    now[0] += RETRY_S + 1
    w.look()
    await settle(w)
    assert server.asked == asked + 1


@pytest.mark.parametrize(
    ("raw", "miles", "metres"),
    [
        ("METAR VABB 251600Z 34005KT 9999 FEW020 25/16 Q1015", 6, 10_000),
        ("METAR VABB 251600Z 34005KT CAVOK 25/16 Q1015", 6, 10_000),
        ("METAR VABB 251600Z 34005KT 0050 FG VV001 25/16", 0.03, 50),
        ("METAR VABB 251600Z 34005KT //// 25/16 Q1015 TEMPO 0800", None, None),
        ("METAR VABB 251600Z 34005KT 10SM CLR", "10+", 10_000),
        ("METAR VABB 251600Z 34005KT 3SM CLR", 3, 4850),
        ("", None, None),
        ("", "x+", None),
        ("", float("nan"), None),
    ],
)
def test_visibility(raw, miles, metres):
    assert visibility(raw, miles) == metres


def test_broken_rows_do_no_harm():
    row = ROWS[0]
    for bad in (
        None,
        5,
        [],
        {},
        {**row, "lat": None},
        {**row, "lon": 999},
        {**row, "icaoId": "<b>"},
    ):
        assert read_report(bad) is None
    odd = {**row, "clouds": [None, {"cover": "XXX", "base": 1}, {"cover": "FEW"}, 7], "wdir": "?"}
    got = read_report({**odd, "wspd": "fast", "temp": True, "wxString": 5, "rawOb": None})
    assert got["clouds"] == [] and got["wind_from"] is None and got["temp"] is None
    assert got["weather"] == "" and got["raw"] == ""


def test_the_page_gets_weather_and_delays(tmp_path):
    settings = Settings(
        _env_file=None, source="simulator", data_dir=tmp_path, write_log=False, weather=False
    )
    with TestClient(create_app(settings)) as c:
        assert c.get("/api/airports").json() == {"reports": [], "loading": False, "delays": {}}
    w = make(Service(), [NOW])
    with TestClient(create_app(settings, airport_weather=w)) as c:
        assert c.get("/api/airports").json()["loading"] is True
        for _ in range(100):
            if body := c.get("/api/airports").json()["reports"]:
                break
        assert len(body) == 5
