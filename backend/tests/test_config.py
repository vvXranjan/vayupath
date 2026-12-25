"""What the server tells the page about itself."""

from fastapi.testclient import TestClient

from vayupath.app import POLICY, create_app
from vayupath.config import Settings


def ask(tmp_path, **extra) -> dict:
    settings = Settings(
        _env_file=None, source="simulator", data_dir=tmp_path, write_log=False, **extra
    )
    with TestClient(create_app(settings)) as client:
        return client.get("/api/config").json()


def test_page_config_has_the_picture_key_and_nothing_else(tmp_path) -> None:
    got = ask(tmp_path, arcgis_key=" abc ", opensky_client_secret="hidden", llm_url="")
    assert got == {"arcgis_key": "abc", "ask": False, "pictures": False}


def test_no_key_is_fine(tmp_path) -> None:
    assert ask(tmp_path) == {"arcgis_key": None, "ask": False, "pictures": False}


def test_the_page_may_reach_every_map_server() -> None:
    for host in (
        "openfreemap.org",
        "mapterhorn.com",
        "nasa.gov",
        "eox.at",
        "arcgis.com",
        "rainviewer.com",
    ):
        assert host in POLICY
