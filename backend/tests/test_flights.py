"""Routes by callsign."""

import gzip
import json

import pytest

from vayupath.flights import FILE, Flights
from vayupath.service import to_row
from vayupath.tracker import Track

from .test_logic import T0, fix


def test_the_shipped_list_is_whole():
    body = json.loads(gzip.decompress(FILE.read_bytes()))
    assert len(body["routes"]) > 30_000 and "CC0" in body["from"]
    airports = body["airports"]
    for line in body["routes"].values():
        stops = line.split("-")
        assert len(stops) >= 2 and all(s in airports for s in stops)
    for code, city, lat, lon in airports.values():
        assert code and city and -90 <= lat <= 90 and -180 <= lon <= 180


def test_lookup():
    f = Flights()
    route = f.route("IGO1001")
    assert route and [s[0] for s in route] == ["MAA", "SIN"]
    assert f.route(None) is None and f.route("") is None and f.route("NOPE1") is None


@pytest.mark.parametrize("bad", [b"", b"nonsense", gzip.compress(b"[]"), gzip.compress(b"{}")])
def test_a_broken_or_missing_list_only_means_no_routes(tmp_path, bad):
    file = tmp_path / "f.gz"
    assert Flights(file).route("IGO1001") is None
    file.write_bytes(bad)
    assert Flights(file).route("IGO1001") is None


def test_rows_carry_the_route():
    assert to_row(Track(fix(T0, callsign="IGO1001")))["route"][0][0] == "MAA"
    assert "route" not in to_row(Track(fix(T0, callsign="SIM001")))
