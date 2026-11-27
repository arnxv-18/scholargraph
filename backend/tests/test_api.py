"""API smoke tests with FastAPI's TestClient (need the live graph; AI calls are not made)."""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.test_graph_integrity import HAS_DB

pytestmark = pytest.mark.skipif(not HAS_DB, reason="Neo4j with a built graph is not available")


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["database"] == "ok"


def test_overview(client):
    body = client.get("/api/stats/overview").json()
    assert body["nodes"]["Paper"] > 0 and body["relationships"]["CITES"] > 0


@pytest.mark.parametrize("path", ["/api/analytics/influential-papers", "/api/analytics/top-authors",
                                  "/api/analytics/communities", "/api/papers/topics"])
def test_analytics_lists(client, path):
    r = client.get(path)
    assert r.status_code == 200 and len(r.json()) > 0


def test_search_neighborhood_path_flow(client):
    hits = client.get("/api/search", params={"q": "graph attention", "types": "Paper"}).json()
    assert hits and hits[0]["label"] == "Paper"
    g = client.get("/api/graph/neighborhood", params={"eid": hits[0]["eid"]}).json()
    assert len(g["nodes"]) > 1 and g["edges"]
    ids = {n["id"] for n in g["nodes"]}
    assert all(e["source"] in ids and e["target"] in ids for e in g["edges"])
    other = next(n for n in g["nodes"] if n["id"] != hits[0]["eid"])
    p = client.get("/api/graph/path", params={"source": hits[0]["eid"], "target": other["id"]}).json()
    assert p["hops"] == 1


def test_semantic_and_keyword_paper_search(client):
    sem = client.get("/api/papers/search", params={"q": "recommending items to users", "limit": 5}).json()
    assert len(sem) == 5 and all(0 < x["score"] <= 1 for x in sem)
    kw = client.get("/api/papers/search", params={"q": "knowledge graph", "mode": "keyword",
                                                  "year_from": 2019, "limit": 5}).json()
    assert kw and all(x["year"] >= 2019 for x in kw)


def test_paper_detail_and_related(client):
    pid = client.get("/api/papers/search", params={"limit": 1}).json()[0]["id"]
    d = client.get(f"/api/papers/{pid}").json()
    assert d["id"] == pid and d["authors"]
    rel = client.get(f"/api/papers/{pid}/related").json()
    assert set(rel) == {"similar", "coupled", "cocited", "cites", "citedBy"}
    assert client.get("/api/papers/W0").status_code == 404


def test_cypher_console_is_read_only(client):
    assert client.post("/api/cypher/run", json={"cypher": "MATCH (n) DETACH DELETE n RETURN 1"}).status_code == 400
    ok = client.post("/api/cypher/run", json={"cypher": "MATCH (p:Paper) RETURN p.title AS t LIMIT 2"})
    assert ok.status_code == 200 and ok.json()["row_count"] == 2


def test_validation_errors(client):
    assert client.get("/api/papers/search", params={"mode": "magic"}).status_code == 422
    assert client.post("/api/ai/query", json={"question": "x"}).status_code == 422
