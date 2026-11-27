"""Failure handling, idempotency, embeddings and graph-algorithm sanity checks."""
import json

import pytest
from fastapi.testclient import TestClient
from neo4j.exceptions import ServiceUnavailable

from app.ai import llm
from app.config import DATA_DIR, get_settings
from app.main import app
from tests.test_graph_integrity import HAS_DB, scalar

needs_db = pytest.mark.skipif(not HAS_DB, reason="Neo4j with a built graph is not available")


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


# ---------------------------------------------------------------- LLM layer
class _FakeModels:
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = 0

    def generate_content(self, **kw):
        self.calls += 1
        self.models_used = getattr(self, "models_used", []) + [kw.get("model")]
        o = self.outcomes.pop(0)
        if isinstance(o, Exception):
            raise o
        return type("R", (), {"text": o})()


def _api_error(code):
    from google.genai import errors
    return errors.APIError(code, {"error": {"code": code, "message": "x", "status": "X"}})


@pytest.fixture
def fake_gemini(monkeypatch):
    def install(*outcomes):
        models = _FakeModels(outcomes)
        monkeypatch.setattr(llm, "_client", lambda: type("C", (), {"models": models})())
        monkeypatch.setattr(llm.time, "sleep", lambda s: None)
        return models
    return install


def test_transient_gemini_errors_are_retried(fake_gemini):
    models = fake_gemini(_api_error(503), _api_error(500), "OK")
    assert llm.generate_text("s", "p") == "OK"
    assert models.calls == 3


def test_overload_moves_to_the_next_model(fake_gemini):
    models = fake_gemini(*[_api_error(503)] * (llm._RETRIES + 1), "OK")
    assert llm.generate_text("s", "p") == "OK"
    assert llm.last_model() == llm.model_chain()[1] and models.calls == llm._RETRIES + 2


def test_persistent_overload_gives_friendly_error(fake_gemini):
    fake_gemini(*[_api_error(503)] * ((llm._RETRIES + 1) * len(llm.model_chain())))
    with pytest.raises(llm.LLMError, match="temporarily overloaded"):
        llm.generate_text("s", "p")


def test_quota_exhaustion_falls_back_to_next_model(fake_gemini):
    models = fake_gemini(_api_error(429), "OK")
    assert llm.generate_text("s", "p") == "OK"
    chain = llm.model_chain()
    assert models.models_used == chain[:2] and llm.last_model() == chain[1]


def test_timeout_falls_back_then_reports_error(fake_gemini):
    import httpx
    models = fake_gemini(httpx.ReadTimeout("slow"), "OK")
    assert llm.generate_text("s", "p") == "OK" and models.calls == 2
    fake_gemini(*[httpx.ReadTimeout("slow")] * len(llm.model_chain()))
    with pytest.raises(llm.LLMError, match="did not respond in time"):
        llm.generate_text("s", "p")


def test_rate_limit_is_reported_as_429(fake_gemini):
    fake_gemini(*[_api_error(429)] * len(llm.model_chain()))
    with pytest.raises(llm.LLMRateLimited) as e:
        llm.generate_text("s", "p")
    assert e.value.status_code == 429


def test_malformed_json_is_an_error(fake_gemini):
    from app.ai.text2cypher import CypherPlan
    fake_gemini("not json at all")
    with pytest.raises(llm.LLMError, match="malformed JSON"):
        llm.generate_json("s", "p", CypherPlan)


def test_fenced_json_is_tolerated(fake_gemini):
    from app.ai.text2cypher import CypherPlan
    fake_gemini('```json\n{"reasoning": "r", "cypher": "MATCH (n) RETURN n"}\n```')
    assert llm.generate_json("s", "p", CypherPlan).cypher == "MATCH (n) RETURN n"


# ------------------------------------------------------------ API failures
@needs_db
def test_missing_api_key_returns_503(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "gemini_api_key", None)
    llm._client.cache_clear()
    try:
        r = client.post("/api/ai/query", json={"question": "who wrote GAT?"})
        assert r.status_code == 503 and "GEMINI_API_KEY" in r.json()["detail"]
        assert client.get("/api/health").json()["ai_enabled"] is False
    finally:
        llm._client.cache_clear()


@needs_db
def test_database_outage_returns_503(client, monkeypatch):
    from app.services import analytics

    def down():
        raise ServiceUnavailable("connection refused")
    monkeypatch.setattr(analytics, "overview", down)
    r = client.get("/api/stats/overview")
    assert r.status_code == 503 and "Neo4j is not reachable" in r.json()["detail"]


@needs_db
def test_rate_limit_propagates_to_client(client, monkeypatch):
    from app.ai import text2cypher

    def limited(*_a, **_k):
        raise llm.LLMRateLimited("Gemini rate limit reached")
    monkeypatch.setattr(text2cypher, "generate_cypher", limited)
    assert client.post("/api/ai/query", json={"question": "anything here"}).status_code == 429


@needs_db
@pytest.mark.parametrize("path", ["/api/analytics/emerging-topics", "/api/analytics/recent-papers"])
def test_trend_endpoints(client, path):
    rows = client.get(path).json()
    assert rows and isinstance(rows, list)


@needs_db
def test_evaluation_endpoint(client):
    r = client.get("/api/evaluation")
    if (DATA_DIR / "eval_results.json").exists():
        assert r.status_code == 200 and "semantic_search" in r.json()
    else:
        assert r.status_code == 404


# --------------------------------------------------------------- ingestion
@needs_db
def test_reloading_the_same_papers_creates_no_duplicates():
    """MERGE-based loading is idempotent: re-running ingestion must not duplicate nodes or edges."""
    from ingest.build_graph import LOAD_CITATIONS, LOAD_PAPERS, run

    papers = json.loads((DATA_DIR / "openalex_works.json").read_text())[:25]
    counts = lambda: (scalar("MATCH (n) RETURN count(n)"), scalar("MATCH ()-[r]->() RETURN count(r)"))  # noqa: E731
    before = counts()
    run(LOAD_PAPERS, rows=papers)
    run(LOAD_CITATIONS, rows=[{"id": p["id"], "references": p["references"]} for p in papers])
    assert counts() == before


def test_snapshot_has_no_duplicate_papers():
    ids = [p["id"] for p in json.loads((DATA_DIR / "openalex_works.json").read_text())]
    assert len(ids) == len(set(ids))


# --------------------------------------------------------------- embeddings
def test_embeddings_are_normalised_and_semantic():
    import math

    from app.ai.embeddings import embed

    a, b, c = embed("graph neural networks"), embed("neural networks on graphs"), embed("tomato soup recipe")
    assert len(a) == get_settings().embedding_dim
    assert math.isclose(sum(x * x for x in a), 1.0, rel_tol=1e-3)
    def cos(x, y):
        return sum(i * j for i, j in zip(x, y, strict=True))
    assert cos(a, b) > cos(a, c) + 0.3


# --------------------------------------------------------------- algorithms
@needs_db
def test_pagerank_rewards_papers_cited_inside_the_graph():
    top = scalar("MATCH (p:Paper) WITH p ORDER BY p.pagerank DESC LIMIT 1 RETURN COUNT { (p)<-[:CITES]-() }")
    assert top >= 10
    uncited_max = scalar("MATCH (p:Paper) WHERE NOT (p)<-[:CITES]-() RETURN max(p.pagerank)")
    assert uncited_max <= scalar("MATCH (p:Paper) RETURN percentileCont(p.pagerank, 0.5)") + 1e-9


@needs_db
def test_louvain_finds_several_sizeable_communities():
    from app.db import run_read

    sizes = [r["n"] for r in run_read(
        "MATCH (p:Paper) WITH p.community AS c, count(*) AS n WHERE n >= 20 RETURN n")]
    assert len(sizes) >= 4


@needs_db
def test_driver_caps_rows_even_without_a_limit():
    """The row cap holds for queries the LIMIT rewrite cannot cover, such as UNION."""
    from app.ai.text2cypher import execute

    q = "MATCH (p:Paper) RETURN p.title AS t UNION MATCH (a:Author) RETURN a.name AS t"
    _, records = execute(q)
    assert len(records) == get_settings().max_query_rows


@needs_db
def test_keyword_search_treats_or_as_a_word():
    r = TestClient(app).get("/api/papers/search", params={"q": "graph OR network", "mode": "keyword", "limit": 3})
    assert r.status_code == 200 and r.json()


@needs_db
def test_sort_applies_to_the_whole_graph_when_there_is_no_query():
    from app.services import papers

    newest = papers.search("", sort="year", limit=5)
    top_year = scalar("MATCH (p:Paper) RETURN max(p.year)")
    assert newest[0]["year"] == top_year
    assert [p["year"] for p in newest] == sorted((p["year"] for p in newest), reverse=True)


@needs_db
def test_author_count_is_returned_for_et_al():
    from app.services import papers

    p = papers.search("", limit=20)
    assert all(x["authorCount"] >= len(x["authors"]) for x in p)


@needs_db
def test_auth_failure_is_reported_as_unavailable(client, monkeypatch):
    from neo4j.exceptions import AuthError

    from app.services import analytics

    def bad_login():
        raise AuthError("bad password")
    monkeypatch.setattr(analytics, "overview", bad_login)
    r = client.get("/api/stats/overview")
    assert r.status_code == 503 and "credentials" in r.json()["detail"]


@needs_db
def test_semantic_search_with_a_narrow_filter_still_finds_matching_papers():
    """Regression: filters used to be applied after taking the global top results,
    so a narrow year range could return nothing although matching papers exist."""
    from app.services import papers

    in_2000 = scalar("MATCH (p:Paper) WHERE p.year = 2000 RETURN count(p)")
    found = papers.search("graph neural networks", "semantic", year_from=2000, year_to=2000, limit=30)
    assert in_2000 > 0 and len(found) == in_2000
    assert all(p["year"] == 2000 for p in found)
    scores = [p["score"] for p in found]
    assert scores == sorted(scores, reverse=True)


@needs_db
def test_semantic_search_without_filters_matches_exact_ranking():
    """The vector index (used without filters) and the exact path find the same top papers.
    Scores can differ in the last decimals, which may swap near-ties; OpenAlex also lists a
    few works twice (e.g. preprint and conference version), so titles are compared."""
    from app.services import papers

    def titles(rows):
        return {p["title"].lower() for p in rows}

    fast = titles(papers.search("knowledge graph embeddings", "semantic", limit=5))
    exact = titles(papers.search("knowledge graph embeddings", "semantic", year_from=1900, limit=5))
    assert fast == exact
