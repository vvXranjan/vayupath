"""Strange requests get a plain refusal. None of them may end in a server error."""

import pytest
from fastapi.testclient import TestClient

from vayupath.app import create_app
from vayupath.config import Settings


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    folder = tmp_path_factory.mktemp("web")
    (folder / "index.html").write_text("page")
    settings = Settings(
        _env_file=None, source="simulator", data_dir=folder, write_log=False, web_dir=folder,
        weather=False,
    )  # fmt: skip
    with TestClient(create_app(settings), raise_server_exceptions=True) as c:
        yield c


BAD = (
    "-1", "0", "99999999999999999999999999", "1e9", "NaN", "%00", "..%2f..%2fetc%2fpasswd", "ü",
    "a" * 3000,
)  # fmt: skip


@pytest.mark.parametrize("bad", BAD)
def test_strange_values(client, bad):
    for path in (
        f"/api/history/{bad}", f"/api/clouds/{bad}.jpg", f"/api/pictures/lights/{bad}/1/1",
        f"/api/pictures/lights/7/{bad}/54", f"/api/pictures/{bad}/7/94/54",
        f"/api/{bad}", f"/{bad}",
    ):  # fmt: skip
        assert client.get(path).status_code in (200, 400, 404, 422), path


@pytest.mark.parametrize("method", ["POST", "PUT", "DELETE", "PATCH"])
def test_only_reading_is_allowed(client, method):
    for path in ("/api/health", "/api/airports", "/api/history", "/api/config", "/"):
        assert client.request(method, path).status_code == 405


@pytest.mark.parametrize(
    "body", [b"", b"{", b"[]", b'{"question": 5}', b'{"question": null}', b"\xff" * 50]
)
def test_broken_questions(client, body):
    r = client.post("/api/ask", content=body, headers={"Content-Type": "application/json"})
    assert r.status_code in (400, 422)


def test_every_answer_has_the_safety_headers(client):
    for path in ("/", "/api/health", "/api/airports", "/nothing"):
        headers = client.get(path).headers
        assert "default-src 'none'" in headers["content-security-policy"]
        assert headers["x-content-type-options"] == "nosniff"
