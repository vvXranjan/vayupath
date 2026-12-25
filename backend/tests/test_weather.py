"""Clouds from EUMETSAT, with recorded answers. Nothing is sent to them from here."""

import asyncio

import httpx
import pytest
from fastapi.testclient import TestClient

from vayupath.app import create_app
from vayupath.config import Settings
from vayupath.weather import MAX_BYTES, RETRY_S, Clouds

JPEG = b"\xff\xd8\xff\xe0 picture"
HOUR = 1_798_200_000  # A full hour


class Eumetsat:
    """Stands in for their server."""

    def __init__(self, *answers) -> None:
        self.answers, self.asked = list(answers), []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request.url.params["time"])
        answer = self.answers.pop(0) if self.answers else httpx.Response(200, content=JPEG)
        if isinstance(answer, Exception):
            raise answer
        return answer


def clouds(server: Eumetsat, now: list[float]) -> Clouds:
    client = httpx.AsyncClient(transport=httpx.MockTransport(server))
    return Clouds(clock=lambda: now[0], client=client)


async def settle(c: Clouds) -> None:
    if c._task:
        await asyncio.gather(c._task, return_exceptions=True)


async def test_one_picture_an_hour_however_many_ask():
    server, now = Eumetsat(), [HOUR + 1200.0]
    c = clouds(server, now)
    assert c.look() == {"taken_at": None, "loading": True, "box": c.look()["box"]}
    for _ in range(50):
        c.look()
    await settle(c)
    assert c.look()["taken_at"] == HOUR and c.picture == JPEG
    assert server.asked == ["2026-12-25T12:00:00.000Z"]
    now[0] += 3600
    c.look()
    await settle(c)
    assert c.look()["taken_at"] == HOUR + 3600 and len(server.asked) == 2
    await c.close()


async def test_before_the_new_picture_is_ready_the_last_one_is_used():
    server, now = Eumetsat(), [HOUR + 300.0]
    c = clouds(server, now)
    c.look()
    await settle(c)
    assert c.look()["taken_at"] == HOUR - 3600
    await c.close()


async def test_a_missing_picture_falls_back_one_hour_then_rests():
    server = Eumetsat(httpx.Response(502), httpx.ReadTimeout("slow"))
    now = [HOUR + 1200.0]
    c = clouds(server, now)
    c.look()
    await settle(c)
    assert c.look() | {"box": 0} == {"taken_at": None, "loading": False, "box": 0}
    assert len(server.asked) == 2
    now[0] += RETRY_S + 1
    c.look()
    await settle(c)
    assert c.look()["taken_at"] == HOUR
    await c.close()


@pytest.mark.parametrize(
    "body", [b"<ServiceException>", b"", b"\x89PNG", b"\xff\xd8\xff" + b"0" * MAX_BYTES]
)
async def test_anything_but_a_picture_is_refused(body):
    server = Eumetsat(httpx.Response(200, content=body), httpx.Response(200, content=body))
    c = clouds(server, [HOUR + 1200.0])
    c.look()
    await settle(c)
    assert c.look()["taken_at"] is None and c.picture == b""
    await c.close()


async def test_an_old_picture_is_not_shown_as_now():
    now = [HOUR + 1200.0]
    c = clouds(Eumetsat(), now)
    c.look()
    await settle(c)
    c._client = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500)))
    now[0] += 5 * 3600
    c.look()
    await settle(c)
    assert c.look()["taken_at"] is None
    await c.close()


def test_routes(tmp_path):
    settings = Settings(_env_file=None, source="simulator", data_dir=tmp_path, write_log=False)
    c = clouds(Eumetsat(), [HOUR + 1200.0])
    with TestClient(create_app(settings, clouds=c)) as client:
        assert client.get("/api/clouds").json()["loading"]
        for _ in range(100):
            got = client.get("/api/clouds").json()
            if got["taken_at"]:
                break
        assert got["taken_at"] == HOUR
        picture = client.get(f"/api/clouds/{HOUR}.jpg")
        assert picture.content == JPEG and picture.headers["content-type"] == "image/jpeg"
        assert client.get(f"/api/clouds/{HOUR - 3600}.jpg").status_code == 404
        assert client.get("/api/clouds/x.jpg").status_code == 422


def test_it_can_be_switched_off(tmp_path):
    settings = Settings(
        _env_file=None, source="simulator", data_dir=tmp_path, write_log=False, weather=False
    )
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/clouds").json()["taken_at"] is None
        assert client.get(f"/api/clouds/{HOUR}.jpg").status_code == 404
