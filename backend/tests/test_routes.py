"""Flight paths, page headers and what the server does with bad or missing files."""

import gzip
import json
from pathlib import Path

import httpx
import pytest

from vayupath import history
from vayupath.app import create_app
from vayupath.models import Batch
from vayupath.recorder import Recorder
from vayupath.routes import Routes, pack, pieces, simplify
from vayupath.service import Service

from .test_logic import T0, fix
from .test_service import Fake, settings


def line(n: int, step_s: float = 60, dlon: float = 0.1):
    return [(T0 + i * step_s, 78 + i * dlon, 20.0, 10_000.0) for i in range(n)]


def test_straight_line_needs_two_points_and_a_corner_is_kept():
    assert len(simplify(line(50))) == 2
    bent = [*line(10), *((T0 + 600 + i * 60, 78.9, 20 + i * 0.1, 10_000.0) for i in range(1, 10))]
    kept = simplify(bent)
    assert len(kept) == 3 and kept[1][1] == pytest.approx(78.9)


def test_height_changes_are_kept():
    climb = [
        (t, lon, lat, min(10_000.0, i * 1000.0)) for i, (t, lon, lat, _) in enumerate(line(30))
    ]
    assert len(simplify(climb)) == 3


@pytest.mark.parametrize("n", [0, 1, 2])
def test_tiny_paths(n):
    assert simplify(line(n)) == line(n)


def test_same_spot_twice_does_not_divide_by_zero():
    assert len(simplify([(T0 + i, 78.0, 20.0, 0.0) for i in range(5)])) == 2


def test_silence_and_jumps_break_the_line():
    late = [(t + 5000, lon + 5, lat, alt) for t, lon, lat, alt in line(3)]
    assert [len(p) for p in pieces([*line(3), *late])] == [3, 3]
    assert [len(p) for p in pieces([*line(3), (T0 + 180, 90.0, 20.0, 0.0)])] == [3]


def test_out_of_order_points_are_dropped():
    a, b, c = line(3)
    assert pieces([a, c, b]) == [[a, c]]


def test_pack_counts_only_aircraft_that_have_a_line():
    body = pack([line(5), line(1), []])
    assert body == {"aircraft": 1, "paths": [[78000, 20000, 100, 78400, 20000, 100]]}


def test_last_day_joins_hours_and_skips_ground(tmp_path):
    r = Recorder(tmp_path)
    for i in range(-3, 4):  # Either side of a full hour
        t = T0 + i * 60
        r.write(
            Batch(
                t=t,
                fixes=[
                    fix(t, lon=78 + i * 0.1),
                    fix(t, lon=77 + i * 0.001, hex="800def", ground=True),
                ],
            )
        )
    body = Routes(tmp_path).last_day(T0 + 600)
    assert body["hours"] == 2 and body["aircraft"] == 1 and len(body["paths"]) == 1


def test_last_day_is_built_once_and_empty_log_is_fine(tmp_path, monkeypatch):
    routes = Routes(tmp_path)
    assert routes.last_day(T0)["paths"] == []
    monkeypatch.setattr(history, "hours", lambda *a: 1 / 0)
    assert routes.last_day(T0)["paths"] == []


def test_the_shipped_sample_is_sound():
    path = Path(__file__).parents[2] / "data" / "routes-sample.json.gz"
    body = json.loads(gzip.decompress(path.read_bytes()))
    assert body["day"] == "2026-12-22" and body["aircraft"] > 1000
    for p in body["paths"]:
        assert len(p) >= 6 and len(p) % 3 == 0
        assert all(68_000 <= x <= 97_500 for x in p[::3])
        assert all(6_000 <= y <= 37_500 for y in p[1::3])
        assert all(-10 <= z <= 200 for z in p[2::3])


async def client(tmp_path, **kw):
    cfg = settings(tmp_path, **kw)
    app = create_app(cfg, Service(cfg, Fake()))
    return app, httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t")


async def test_headers_and_missing_files(tmp_path):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<p>hi")
    (web / "assets" / "a-1.js").write_text("1")
    (tmp_path / "secret.txt").write_text("no")
    cfg = settings(tmp_path)
    cfg.web_dir = web
    app = create_app(cfg, Service(cfg, Fake()))
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
            page = await c.get("/")
            assert "default-src 'none'" in page.headers["content-security-policy"]
            assert page.headers["x-content-type-options"] == "nosniff"
            assert page.headers["cache-control"] == "no-cache"
            assert "immutable" in (await c.get("/assets/a-1.js")).headers["cache-control"]
            # A missing file may be there after the next deploy, so its absence is not kept.
            gone = await c.get("/assets/gone.js")
            assert gone.status_code == 404 and gone.headers["cache-control"] == "no-cache"
            assert (await c.get("/api/routes/sample")).status_code == 404
            assert (await c.get("/api/routes")).json()["paths"] == []
            assert (await c.get("/api/history/0")).status_code == 404
            assert (await c.get("/api/history/-5")).status_code == 404
            assert (await c.get("/api/history/999999999999999999999")).status_code == 404
            assert (await c.get("/api/history/abc")).status_code == 422
            for path in ("/docs", "/openapi.json", "/nothing", "/%2e%2e/secret.txt"):
                assert (await c.get(path)).status_code == 404, path
            assert (await c.post("/api/health")).status_code == 405
