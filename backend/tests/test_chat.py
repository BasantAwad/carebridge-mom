"""The chat: what it answers from the log, what it refuses, and what it is allowed to send to a search engine.

The guard rails are the point of this file. A question about her body, her medicine or a number is never searched,
and the query that is sent carries the question and nothing else — no medication name, no reading, no context.
"""
import pytest
from fastapi.testclient import TestClient

from app import chat as chat_mod
from app import websearch as ws_mod
from app.config import Settings
from app.main import create_app

P = {"Authorization": "Bearer patient-secret"}


class FakeSearch:
    """A search engine that records what it was asked. No network, no results unless the test says so."""

    def __init__(self, results=None, fail=None, configured=True, healthy=True):
        self.results = results if results is not None else [ws_mod.Result("عنوان", "https://example.org/a", "مقتطف")]
        self.fail, self._configured, self._healthy = fail, configured, healthy
        self.queries = []

    def configured(self):
        return self._configured

    def health(self, now=None):
        return self._healthy

    def search(self, query):
        self.queries.append(query)
        if self.fail:
            raise self.fail
        return self.results


@pytest.fixture()
def env(monkeypatch):
    monkeypatch.setattr("app.notifier.send_caregiver", lambda *a, **k: True)
    s = Settings(db_path=":memory:", patient_token="patient-secret", caregiver_token="caregiver-secret",
                 scheduler_enabled=False)
    app = create_app(s)
    with TestClient(app) as client:
        yield client, app


def ask(client, text, **kw):
    return client.post("/v1/assistant/chat", json={"text": text}, headers=P, **kw).json()


# ---------------------------------------------------------------- the guard, as a pure function

@pytest.mark.parametrize("question,reason", [
    ("عندي صداع من الصبح", "medical"),
    ("ينفع اخد دوا تاني", "medical"),
    ("كام حبة آخد", "medical"),
    ("الضغط بتاعي كام", "medical"),
    ("انا وقعت في الحمام", "urgent"),
    ("عندي 150", "numbers"),
    ("what is 107", "numbers"),
    ("عندي 150 سكر", "medical"),        # a number AND a health word: refused for both, before the number is even read
])
def test_questions_about_her_are_never_searched(question, reason):
    assert chat_mod.refusal(question) == reason
    assert chat_mod.search_query(question)[0] is None


def test_a_medication_name_is_enough_to_refuse():
    # "كونكور" is not a medical word in the list, but it is one of her medicines: the query must not carry it.
    assert chat_mod.refusal("كونكور امتى", med_names=("كونكور 5 مجم",)) == "medication"
    # a guard word anywhere in the sentence refuses it too, and that is fine: both answers are "not searched"
    assert chat_mod.refusal("كونكور بيتاخد امتى", med_names=("كونكور 5 مجم",)) in ("medical", "medication")


@pytest.mark.parametrize("question", ["مين رئيس مصر", "ايه هي عاصمة اليابان", "الطقس النهاردة ايه"])
def test_general_questions_may_be_searched(question):
    query, why = chat_mod.search_query(question)
    assert why == "ok" and query == question


def test_the_query_is_the_question_and_nothing_else():
    query, _ = chat_mod.search_query("مين رئيس مصر")
    assert query == "مين رئيس مصر"           # no name, no reading, no "my mother", no context appended


# ---------------------------------------------------------------- the turn, end to end

def test_a_dose_question_is_answered_from_the_log_and_never_searched(env):
    client, app = env
    app.state.search = FakeSearch()
    out = ask(client, "الدوا الجاي امتى")
    assert out["kind"] == "answer" and out["searched"] is False
    assert app.state.search.queries == []
    assert "دوا" in out["reply"]


def test_a_medical_question_is_refused_and_never_searched(env):
    client, app = env
    app.state.search = FakeSearch()
    out = ask(client, "ينفع اخد حبة زيادة")
    assert out["kind"] == "refused" and out["searched"] is False
    assert app.state.search.queries == []
    assert "دكتور" in out["reply"]


def test_a_general_question_is_searched_and_comes_back_with_its_links(env):
    client, app = env
    app.state.search = FakeSearch()
    out = ask(client, "الطقس النهاردة ايه")
    assert out["kind"] == "search" and out["searched"] is True
    assert app.state.search.queries == ["الطقس النهاردة ايه"]
    assert out["links"] == [{"title": "عنوان", "url": "https://example.org/a", "snippet": "مقتطف"}]
    assert "النت" in out["reply"]        # it says it searched


def test_search_switched_off_says_so_plainly(env):
    client, app = env
    app.state.search = FakeSearch(configured=False, healthy=False)
    out = ask(client, "الطقس النهاردة ايه")
    assert out["kind"] == "unavailable"
    assert "مش متاح" in out["reply"] and out["links"] == []


def test_search_engine_down_says_so_plainly(env):
    client, app = env
    app.state.search = FakeSearch(fail=ws_mod.SearchUnavailable("boom"))
    out = ask(client, "الطقس النهاردة ايه")
    assert out["kind"] == "unavailable" and "مش متاح" in out["reply"]


def test_no_results_is_not_the_same_as_unavailable(env):
    client, app = env
    app.state.search = FakeSearch(results=[])
    out = ask(client, "الطقس النهاردة ايه")
    assert out["kind"] == "search" and out["searched"] is True and out["links"] == []
    assert "ما لقيتش" in out["reply"]


def test_a_question_with_a_number_never_leaves_the_house(env):
    client, app = env
    app.state.search = FakeSearch()
    out = ask(client, "سكري 250 الصبح")
    assert out["searched"] is False and app.state.search.queries == []
    assert out["kind"] in ("refused", "answer")


def test_only_http_links_survive(monkeypatch):
    import io, json as _json
    payload = {"results": [{"title": "سيء", "url": "javascript:alert(1)", "content": ""},
                           {"title": "كويس", "url": "https://example.org/b", "content": "نص"}]}

    class Response(io.BytesIO):
        status = 200
        def __enter__(self): return self
        def __exit__(self, *a): return False

    monkeypatch.setattr("urllib.request.urlopen", lambda *a, **k: Response(_json.dumps(payload).encode()))
    out = ws_mod.SearxngClient(base_url="http://localhost:8080").search("مين رئيس مصر")
    assert [r.url for r in out] == ["https://example.org/b"]   # a javascript: link never reaches the phone


def test_status_says_whether_search_works(env):
    client, app = env
    app.state.search = FakeSearch()
    st = client.get("/v1/assistant/status", headers=P).json()
    assert st["search_configured"] is True and st["search_available"] is True


def test_empty_question_is_rejected(env):
    client, _ = env
    assert client.post("/v1/assistant/chat", json={"text": ""}, headers=P).status_code == 422


def test_a_caregiver_phone_can_use_the_chat_too(env):
    client, app = env
    app.state.search = FakeSearch()
    out = client.post("/v1/assistant/chat", json={"text": "الدوا الجاي امتى"},
                      headers={"Authorization": "Bearer caregiver-secret"}).json()
    assert out["kind"] == "answer"
