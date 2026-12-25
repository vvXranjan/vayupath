"""Ask the map: the language model is replaced by recorded answers, good and bad."""

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from vayupath.app import create_app
from vayupath.ask import Asker, AskError, Search, _schema
from vayupath.config import Settings

EMPTY = {name: None for name in Search.model_fields} | {"count": False}
CASES = json.loads((Path(__file__).parents[2] / "shared" / "ask_cases.json").read_text())


def reply(content: object, status: int = 200) -> httpx.Response:
    text = content if isinstance(content, str) else json.dumps(content)
    return httpx.Response(status, json={"choices": [{"message": {"content": text}}]})


class Model:
    def __init__(self, *answers) -> None:
        self.answers, self.requests = list(answers), []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        return answer


def asker(model: Model, clock=lambda: 0.0, key="secret-key", minute=5, day=8) -> Asker:
    client = httpx.AsyncClient(transport=httpx.MockTransport(model))
    return Asker("https://llm.test/v1", SecretStr(key), "small", minute, day, client, clock)


async def test_a_good_answer_is_checked_and_remembered():
    model = Model(reply(EMPTY | {"place": "Delhi", "doing": "circling"}))
    a = asker(model)
    first = await a.read("  who is   waiting over the capital? ")
    assert first["place"] == "Delhi" and first["doing"] == "circling"
    assert await a.read("WHO is waiting over the capital?") == first
    assert len(model.requests) == 1
    sent = json.loads(model.requests[0].content)
    assert model.requests[0].headers["authorization"] == "Bearer secret-key"
    assert sent["response_format"]["json_schema"]["strict"] is True
    # The question travels as data in its own message, apart from the instructions.
    assert json.loads(sent["messages"][1]["content"]) == {
        "question": "who is waiting over the capital?"
    }


@pytest.mark.parametrize(
    "bad",
    [
        "Sure! Here is a poem.",
        "",
        "[]",
        {"place": "Delhi"},
        EMPTY | {"doing": "exploding"},
        EMPTY | {"extra": "<script>"},
        EMPTY | {"airline": "igo; drop table"},
        EMPTY | {"above_m": -5},
        EMPTY | {"above_m": "NaN"},
        EMPTY | {"place": "x" * 500},
        EMPTY | {"name": "<img src=x>"},
    ],
)
async def test_anything_outside_the_form_is_thrown_away(bad):
    with pytest.raises(AskError) as e:
        await asker(Model(reply(bad))).read("anything")
    assert e.value.status == 502


@pytest.mark.parametrize(
    ("answer", "status"),
    [
        (httpx.Response(429), 429),
        (httpx.Response(401, text="bad key secret-key"), 502),
        (httpx.Response(200, text="not json"), 502),
        (httpx.Response(200, json={"choices": []}), 502),
        (httpx.Response(200, json={"choices": [{"message": {"content": None}}]}), 502),
        (httpx.ReadTimeout("slow"), 502),
        (httpx.ConnectError("no network"), 502),
    ],
)
async def test_failures_get_a_plain_reason_and_never_the_key(answer, status, caplog):
    with pytest.raises(AskError) as e:
        await asker(Model(answer)).read("private question")
    assert e.value.status == status
    assert "secret-key" not in str(e.value) + caplog.text
    assert "private question" not in caplog.text


async def test_limits_a_minute_and_a_day():
    now = [0.0]
    a = asker(Model(reply(EMPTY)), clock=lambda: now[0], minute=2, day=3)
    await a.read("one")
    await a.read("two")
    with pytest.raises(AskError, match="minute"):
        await a.read("three")
    now[0] = 61
    await a.read("three")
    now[0] = 200
    with pytest.raises(AskError, match="Today"):
        await a.read("four")
    assert await a.read("one") is not None  # Remembered, so it costs nothing
    now[0] = 86_500
    await a.read("four")


async def test_without_a_key_nothing_is_sent():
    model = Model(reply(EMPTY))
    a = asker(model, key=" ")
    assert not a.ready
    with pytest.raises(AskError) as e:
        await a.read("hello")
    assert e.value.status == 503 and not model.requests


@pytest.mark.parametrize("question", ["", "   ", "x" * 201])
async def test_empty_or_long_questions_cost_nothing(question):
    model = Model(reply(EMPTY))
    with pytest.raises(AskError) as e:
        await asker(model).read(question)
    assert e.value.status == 400 and not model.requests


def test_route(tmp_path):
    settings = Settings(
        _env_file=None, source="simulator", data_dir=tmp_path, write_log=False, weather=False
    )
    a = asker(Model(reply(EMPTY | {"sort": "highest"}), httpx.Response(500)))
    with TestClient(create_app(settings, asker=a)) as client:
        assert client.get("/api/config").json()["ask"] is True
        assert client.post("/api/ask", json={"question": "top one"}).json()["sort"] == "highest"
        answer = client.post("/api/ask", json={"question": "something else"})
        assert answer.status_code == 502
        assert answer.json()["detail"] == "The language model did not answer."
        assert client.post("/api/ask", json={}).status_code == 422
        assert client.post("/api/ask", json={"question": "x" * 100_000}).status_code == 422
        assert client.post("/api/ask", content=b"{{{").status_code == 422


def test_the_form_suits_strict_mode():
    schema = _schema()
    assert schema["additionalProperties"] is False
    assert set(schema["required"]) == set(schema["properties"]) == set(Search.model_fields)


def test_the_worked_examples_fit_the_form():
    for case in CASES:
        want = {k: v for k, v in case["want"].items() if k != "name" or "-" not in v}
        Search.model_validate(EMPTY | want)
