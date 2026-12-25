"""NASA's pictures, with recorded answers. Nothing is sent to NASA from here."""

import asyncio
import time

import httpx
from fastapi.testclient import TestClient

from vayupath import pictures
from vayupath.app import create_app
from vayupath.config import Settings
from vayupath.pictures import BOX, INDIA, Pictures, tiles

PNG = b"\x89PNG picture"
PATNA = ("lights", 7, 94, 54)


class Nasa:
    def __init__(self, answer=lambda: httpx.Response(200, content=PNG)) -> None:
        self.answer, self.asked = answer, []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(str(request.url))
        return self.answer()


def gallery(folder, server: Nasa, now=None) -> Pictures:
    client = httpx.AsyncClient(transport=httpx.MockTransport(server))
    return Pictures(folder, client, clock=lambda: (now or [0.0])[0])


async def test_a_picture_is_fetched_once_and_survives_a_restart(tmp_path):
    server = Nasa()
    first = gallery(tmp_path, server)
    got = await asyncio.gather(*(first.get(*PATNA) for _ in range(30)))
    assert got == [PNG] * 30 and len(server.asked) == 1
    assert server.asked[0].endswith("/7/54/94.png")  # NASA wants the row before the column
    assert await gallery(tmp_path, server).get(*PATNA) == PNG
    assert len(server.asked) == 1
    assert not list(tmp_path.rglob("*.part"))


async def test_a_damaged_or_stuck_file_is_fetched_again(tmp_path, monkeypatch):
    kept = tmp_path / "lights" / "7" / "94_54.png"
    kept.parent.mkdir(parents=True)
    for damaged in (b"", b"<html>", b"\0" * 500):
        kept.write_bytes(damaged)
        assert await gallery(tmp_path, Nasa()).get(*PATNA) == PNG
        assert kept.read_bytes() == PNG

    def stuck(_):
        time.sleep(0.4)
        return b"late"

    monkeypatch.setattr(pictures, "DISK_S", 0.05)
    monkeypatch.setattr("pathlib.Path.read_bytes", stuck)
    assert await gallery(tmp_path, Nasa()).get(*PATNA) == PNG


async def test_a_wrong_answer_is_not_kept(tmp_path):
    for bad in (
        httpx.Response(500),
        httpx.Response(200, content=b"<html>"),
        httpx.Response(200, content=PNG + b"0" * 1_000_000),
    ):
        g = gallery(tmp_path, Nasa(lambda bad=bad: bad))
        assert await g.get(*PATNA) is None
    assert not [p for p in tmp_path.rglob("*") if p.is_file()]
    assert await gallery(tmp_path, Nasa()).get(*PATNA) == PNG


async def test_rests_after_failures_and_starts_again(tmp_path):
    def broken():
        raise httpx.ConnectError("no")

    now, server = [0.0], Nasa(broken)
    g = gallery(tmp_path, server, now)
    for x in range(90, 100):
        await g.get("lights", 7, x, 54)
    assert len(server.asked) == 5
    now[0] += 61
    server.answer = lambda: httpx.Response(200, content=PNG)
    assert await g.get(*PATNA) == PNG


def test_only_what_the_map_can_show():
    ok = Pictures.allowed
    assert ok(*PATNA) and ok("earth", 3, 5, 3)
    assert not ok("lights", 7, 10, 40)  # America
    assert not ok("lights", 9, 376, 216) and not ok("lights", -1, 0, 0)
    assert not ok("../secrets", 7, 94, 54)


def test_india_is_a_small_download():
    count = sum(len(a) * len(b) for a, b in (tiles(INDIA, z) for z in range(3, 9)))
    assert count < 900
    assert set(tiles(INDIA, 8)[0]) <= set(tiles(BOX, 8)[0])


async def test_fills_up_in_the_background(tmp_path):
    server = Nasa(lambda: httpx.Response(200, content=PNG))
    g = gallery(tmp_path, server)
    g.warm()
    g.warm()
    for _ in range(200):
        await asyncio.sleep(0.01)
        if len(server.asked) > 60:
            break
    assert len(server.asked) > 60 and len(set(server.asked)) == len(server.asked)
    await g.close()


def app(tmp_path, g):
    settings = Settings(
        _env_file=None, source="simulator", data_dir=tmp_path, write_log=False, pictures=False
    )
    return create_app(settings, pictures=g)


def test_browsers_may_keep_them(tmp_path):
    with TestClient(app(tmp_path, gallery(tmp_path, Nasa()))) as c:
        r = c.get("/api/pictures/lights/7/94/54")
        assert r.content == PNG and "immutable" in r.headers["cache-control"]
        assert c.get("/api/pictures/lights/7/10/40").status_code == 404
        assert c.get("/api/pictures/other/7/94/54").status_code == 404
        assert c.get("/api/config").json()["pictures"] is True


def test_a_failure_is_not_kept_by_browsers(tmp_path):
    with TestClient(app(tmp_path, gallery(tmp_path, Nasa(lambda: httpx.Response(500))))) as c:
        r = c.get("/api/pictures/lights/7/94/54")
        assert r.status_code == 503 and r.headers["cache-control"] == "no-store"


def test_can_be_turned_off(tmp_path):
    with TestClient(app(tmp_path, None)) as c:
        assert c.get("/api/config").json()["pictures"] is False
        assert c.get("/api/pictures/lights/7/94/54").status_code == 404
