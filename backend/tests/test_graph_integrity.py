"""Integration tests against the live Neo4j graph (skipped if it is not running)."""
import pytest

from app.db import get_driver, run_read

try:
    get_driver().verify_connectivity()
    HAS_DB = bool(run_read("MATCH (p:Paper) RETURN count(p) AS c")[0]["c"])
except Exception:  # noqa: BLE001
    HAS_DB = False

pytestmark = pytest.mark.skipif(not HAS_DB, reason="Neo4j with a built graph is not available")


def scalar(q):
    return run_read(q)[0][0]


def test_uniqueness_constraints_exist():
    names = {r["name"] for r in run_read("SHOW CONSTRAINTS YIELD name RETURN name")}
    assert {"paper_id", "author_id", "inst_id", "venue_id", "topic_id", "keyword_name"} <= names


def test_vector_and_fulltext_indexes_online():
    rows = run_read("SHOW INDEXES YIELD name, state WHERE name IN ['paper_embedding', 'entity_search'] RETURN name, state")
    assert {r["name"]: r["state"] for r in rows} == {"paper_embedding": "ONLINE", "entity_search": "ONLINE"}


def test_almost_every_paper_has_an_author():
    # A few OpenAlex records have no authorship data at all; keep that below 2%.
    missing = scalar("MATCH (p:Paper) WHERE NOT (p)<-[:WROTE]-(:Author) RETURN count(p)")
    total = scalar("MATCH (p:Paper) RETURN count(p)")
    assert missing / total < 0.02


def test_citations_connect_papers_only_and_no_self_citations():
    assert scalar("MATCH (a)-[:CITES]->(b) WHERE NOT a:Paper OR NOT b:Paper RETURN count(*)") == 0
    assert scalar("MATCH (p:Paper)-[:CITES]->(p) RETURN count(p)") == 0


def test_relationship_directions():
    assert scalar("MATCH (:Paper)-[r:WROTE]->() RETURN count(r)") == 0
    assert scalar("MATCH (:Author)-[r:ABOUT]->() RETURN count(r)") == 0


def test_derived_edges_and_algorithms_present():
    assert scalar("MATCH ()-[r:SIMILAR_TO]->() RETURN count(r)") > 0
    assert scalar("MATCH ()-[r:COAUTHOR]->() RETURN count(r)") > 0
    assert scalar("MATCH (p:Paper) WHERE p.pagerank IS NULL OR p.community IS NULL RETURN count(p)") == 0
    assert scalar("MATCH (p:Paper) WHERE p.embedding IS NULL RETURN count(p)") == 0


def test_coauthor_weight_matches_shared_papers():
    rows = run_read("""
        MATCH (a:Author)-[c:COAUTHOR]->(b:Author) WITH a, b, c LIMIT 200
        MATCH (a)-[:WROTE]->(p:Paper)<-[:WROTE]-(b)
        WITH a, b, c, count(p) AS shared RETURN c.weight = shared AS ok""")
    assert rows and all(r["ok"] for r in rows)


def test_read_transaction_rejects_writes():
    """Second security layer: even if the guard were bypassed, Neo4j refuses writes."""
    from neo4j.exceptions import ClientError

    with pytest.raises(ClientError):
        run_read("CREATE (:ShouldNotExist) RETURN 1")
    assert scalar("MATCH (n:ShouldNotExist) RETURN count(n)") == 0
