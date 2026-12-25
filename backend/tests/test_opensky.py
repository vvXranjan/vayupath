import httpx
import pytest

from vayupath.sources.base import SourceError
from vayupath.sources.opensky import OpenSky, parse_state

# Hand-written from the documented field order. Not recorded data.
ROW = ["800ABC", "IGO123  ", "India", 100, 101, 77.1, 28.6, 9000.0, False, 220.0, 90.0, 1.5,
       None, 9200.0, None, False, 0]  # fmt: skip


def make(handler, **kw) -> OpenSky:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    args = {"client_id": "id", "client_secret": "s", "interval_s": 90, "terms_accepted": True}
    return OpenSky(**(args | kw), client=client)


def test_parse_row():
    f = parse_state(ROW)
    assert (f.hex, f.callsign, f.t, f.seen, f.alt, f.alt_src) == (
        "800abc", "IGO123", 100, 101, 9200, "geo",
    )  # fmt: skip


def test_any_value_may_be_null():
    for i in (1, 4, 7, 9, 10, 11, 13):
        row = ROW.copy()
        row[i] = None
        assert parse_state(row) is not None
    for i in (0, 3, 5, 6):
        row = ROW.copy()
        row[i] = None
        assert parse_state(row) is None


def test_refuses_without_accepted_terms():
    with pytest.raises(ValueError, match="licence"):
        make(lambda r: httpx.Response(200), terms_accepted=False)


async def test_token_is_reused_then_refreshed_after_401():
    tokens, calls = [], []

    def handler(r: httpx.Request) -> httpx.Response:
        if r.method == "POST":
            tokens.append(f"t{len(tokens)}")
            return httpx.Response(200, json={"access_token": tokens[-1], "expires_in": 1800})
        calls.append(r.headers["authorization"])
        if len(calls) == 3:
            return httpx.Response(401)
        return httpx.Response(
            200, json={"time": 101, "states": [ROW]}, headers={"X-Rate-Limit-Remaining": "3996"}
        )

    s = make(handler)
    for _ in range(3):
        assert len((await s.next_batch()).fixes) == 1
    assert calls == ["Bearer t0", "Bearer t0", "Bearer t0", "Bearer t1"]
    assert s.credits_left == 3996


async def test_rate_limit_and_empty_reply():
    def limited(r):
        if r.method == "POST":
            return httpx.Response(200, json={"access_token": "t"})
        return httpx.Response(429, headers={"X-Rate-Limit-Retry-After-Seconds": "900"})

    with pytest.raises(SourceError) as e:
        await make(limited).next_batch()
    assert e.value.retry_after_s == 900

    def empty(r):
        if r.method == "POST":
            return httpx.Response(200, json={"access_token": "t"})
        return httpx.Response(200, json={"time": 1, "states": None})

    assert (await make(empty).next_batch()).fixes == []


async def test_secret_never_appears_in_errors():
    s = make(lambda r: httpx.Response(401), client_secret="topsecret")
    with pytest.raises(SourceError) as e:
        await s.next_batch()
    assert "topsecret" not in str(e.value)
