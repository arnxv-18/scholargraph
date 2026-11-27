"""REST API routes."""
from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from neo4j.exceptions import Neo4jError
from pydantic import BaseModel, Field

from .ai import rag, text2cypher
from .ai.cypher_guard import UnsafeQueryError
from .config import DATA_DIR, get_settings
from .db import get_driver
from .services import analytics, graph, papers

router = APIRouter(prefix="/api")


# ------------------------------------------------------------------ system
@router.get("/health", tags=["system"])
def health():
    try:
        get_driver().verify_connectivity()
        db = "ok"
    except Exception as e:  # noqa: BLE001 - report any connectivity failure
        db = f"unavailable: {e.__class__.__name__}"
    s = get_settings()
    return {"database": db, "ai_enabled": s.ai_enabled, "llm_model": s.gemini_model if s.ai_enabled else None}


@router.get("/evaluation", tags=["system"])
def evaluation():
    """Measured evaluation results written by `python -m evaluation.run_all`."""
    path = DATA_DIR / "eval_results.json"
    if not path.exists():
        raise HTTPException(404, "Evaluation has not been run yet")
    return json.loads(path.read_text())


# --------------------------------------------------------------- analytics
@router.get("/stats/overview", tags=["analytics"])
def stats_overview():
    return analytics.overview()


@router.get("/analytics/influential-papers", tags=["analytics"])
def influential_papers(limit: int = Query(15, ge=1, le=100)):
    return analytics.influential_papers(limit)


@router.get("/analytics/top-authors", tags=["analytics"])
def top_authors(limit: int = Query(15, ge=1, le=100)):
    return analytics.top_authors(limit)


@router.get("/analytics/communities", tags=["analytics"])
def communities(min_size: int = Query(8, ge=2), limit: int = Query(12, ge=1, le=50)):
    return analytics.communities(min_size, limit)


@router.get("/analytics/emerging-topics", tags=["analytics"])
def emerging_topics(split_year: int = Query(2022, ge=2000, le=2030), limit: int = Query(8, ge=1, le=30)):
    return analytics.emerging_topics(split_year, limit=limit)


@router.get("/analytics/recent-papers", tags=["analytics"])
def recent_papers(since: int = Query(2023, ge=2000, le=2030), limit: int = Query(8, ge=1, le=30)):
    return analytics.recent_papers(since, limit)


# ------------------------------------------------------------------- graph
@router.get("/search", tags=["graph"])
def search(q: str = Query(..., min_length=1, max_length=200),
           types: str | None = Query(None, description="comma-separated labels"),
           limit: int = Query(15, ge=1, le=50)):
    labels = [t.strip() for t in types.split(",")] if types else None
    return graph.search_entities(q, labels, limit)


@router.get("/graph/neighborhood", tags=["graph"])
def neighborhood(eid: str, limit: int = Query(60, ge=5, le=200), similar: bool = True):
    return graph.neighborhood(eid, limit, similar)


@router.get("/graph/node", tags=["graph"])
def node(eid: str):
    result = graph.node_details(eid)
    if result is None:
        raise HTTPException(404, "Node not found")
    return result


@router.get("/graph/path", tags=["graph"])
def path(source: str, target: str, max_hops: int = Query(6, ge=1, le=8)):
    if source == target:
        raise HTTPException(400, "Source and target must be different")
    return graph.find_paths(source, target, max_hops)


# ------------------------------------------------------------------ papers
@router.get("/papers/search", tags=["papers"])
def paper_search(q: str = Query("", max_length=300),
                 mode: Literal["semantic", "keyword"] = "semantic",
                 year_from: int | None = Query(None, ge=1900, le=2100),
                 year_to: int | None = Query(None, ge=1900, le=2100),
                 topic: str | None = Query(None, max_length=100),
                 sort: Literal["relevance", "citations", "year"] = "relevance",
                 limit: int = Query(20, ge=1, le=100)):
    return papers.search(q, mode, year_from, year_to, topic, limit, sort)


@router.get("/papers/topics", tags=["papers"])
def paper_topics():
    return papers.topics()


@router.get("/papers/{paper_id}", tags=["papers"])
def paper_detail(paper_id: str):
    result = papers.detail(paper_id)
    if result is None:
        raise HTTPException(404, "Paper not found")
    return result


@router.get("/papers/{paper_id}/related", tags=["papers"])
def paper_related(paper_id: str, limit: int = Query(8, ge=1, le=30)):
    if not papers.exists(paper_id):
        raise HTTPException(404, "Paper not found")
    return papers.related(paper_id, limit)


# ---------------------------------------------------------------------- AI
class Question(BaseModel):
    question: str = Field(..., min_length=3, max_length=500)


class CypherIn(BaseModel):
    cypher: str = Field(..., min_length=5, max_length=4000)


@router.post("/ai/query", tags=["ai"])
def ai_query(body: Question):
    """Natural language -> validated read-only Cypher -> answer."""
    return text2cypher.ask(body.question)


@router.post("/ai/research", tags=["ai"])
def ai_research(body: Question):
    """GraphRAG answer with cited source papers."""
    return rag.research_answer(body.question)


@router.post("/ai/explain-paper/{paper_id}", tags=["ai"])
def ai_explain(paper_id: str):
    result = rag.explain_paper(paper_id)
    if result is None:
        raise HTTPException(404, "Paper not found")
    return result


@router.post("/cypher/run", tags=["ai"])
def run_cypher(body: CypherIn):
    """Run a user-edited query through the same read-only guard (no LLM)."""
    try:
        cypher, records = text2cypher.execute(body.cypher)
    except UnsafeQueryError as e:
        raise HTTPException(400, f"Rejected: {e}") from e
    except Neo4jError as e:
        raise HTTPException(400, f"Query failed: {e.message}") from e
    return text2cypher.to_result(cypher, records)
