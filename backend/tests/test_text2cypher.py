"""Text-to-Cypher pipeline with a fake LLM (no API key needed).

Checks the orchestration: guard rejection -> retry with feedback, Neo4j error
-> retry with feedback, graph extraction and answer generation.
"""
import pytest

from app.ai import text2cypher
from app.ai.text2cypher import CypherPlan
from tests.test_graph_integrity import HAS_DB

pytestmark = pytest.mark.skipif(not HAS_DB, reason="Neo4j with a built graph is not available")


class FakeLLM:
    def __init__(self, queries):
        self.queries = list(queries)
        self.prompts = []

    def generate_json(self, system, prompt, schema):
        self.prompts.append(prompt)
        return CypherPlan(reasoning="test", cypher=self.queries.pop(0))

    def generate_text(self, system, prompt, temperature=0.2):
        return "summary"

    def last_model(self):
        return "fake-model"


@pytest.fixture
def fake(monkeypatch):
    def install(*queries):
        llm = FakeLLM(queries)
        monkeypatch.setattr(text2cypher, "llm", llm)
        return llm
    return install


def test_happy_path_returns_rows_graph_and_answer(fake):
    fake("MATCH p = (a:Author)-[:WROTE]->(:Paper) RETURN p LIMIT 3")
    r = text2cypher.ask("show some authorship")
    assert r["ok"] and r["row_count"] == 3 and r["answer"] == "summary"
    assert r["graph"]["nodes"] and r["graph"]["edges"]
    assert r["attempts"] == [] and r["model"] == "fake-model"


def test_unsafe_query_triggers_self_correction(fake):
    llm = fake("MATCH (n) DETACH DELETE n RETURN 1", "MATCH (p:Paper) RETURN count(p) AS n")
    r = text2cypher.ask("how many papers")
    assert r["ok"] and r["rows"][0]["n"] > 0
    assert len(r["attempts"]) == 1 and "Rejected by guard" in r["attempts"][0]["error"]
    assert "read-only" in llm.prompts[1]


def test_neo4j_error_is_fed_back(fake):
    llm = fake("MATCH (p:Paper) RETURN p.title ORDER BY nonexistent_var", "MATCH (p:Paper) RETURN p.title LIMIT 1")
    r = text2cypher.ask("a paper")
    assert r["ok"] and len(r["attempts"]) == 1
    assert "Neo4j error" in llm.prompts[1]


def test_gives_up_after_two_failures(fake):
    fake("CREATE (x) RETURN x", "MERGE (x:A) RETURN x")
    r = text2cypher.ask("break things")
    assert r["ok"] is False and len(r["attempts"]) == 2
    assert run_count_of_label("A") == 0


def run_count_of_label(label):
    from app.db import run_read
    return run_read(f"MATCH (n:{label}) RETURN count(n) AS c")[0]["c"]
