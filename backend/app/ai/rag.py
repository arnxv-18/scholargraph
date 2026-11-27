"""GraphRAG: vector retrieval + graph expansion + grounded generation."""
from __future__ import annotations

from ..db import records_to_dicts, run_read
from ..services import papers as paper_service
from . import llm
from .embeddings import embed
from .prompts import EXPLAIN_SYSTEM, RAG_SYSTEM


def retrieve(question: str, k: int = 8) -> list[dict]:
    """Semantic retrieval, then enrich each hit with its graph neighbourhood."""
    return records_to_dicts(run_read("""
        CALL db.index.vector.queryNodes('paper_embedding', $k, $vec) YIELD node AS p, score
        RETURN p.id AS id, p.title AS title, p.year AS year, p.citedBy AS citedBy,
               substring(coalesce(p.abstract, ''), 0, 900) AS abstract, round(score, 3) AS score,
               COLLECT { MATCH (a:Author)-[:WROTE]->(p) RETURN a.name LIMIT 5 } AS authors,
               COLLECT { MATCH (p)-[:ABOUT]->(t:Topic) RETURN t.name } AS topics,
               COLLECT { MATCH (p)-[:PUBLISHED_IN]->(v:Venue) RETURN v.name }[0] AS venue,
               COUNT { (p)<-[:CITES]-(:Paper) } AS citedInCorpus,
               COLLECT { MATCH (p)-[:CITES]->(r:Paper) RETURN r.title ORDER BY r.pagerank DESC LIMIT 3 } AS keyReferences
        ORDER BY score DESC
    """, {"vec": embed(question), "k": k}))


def _context(sources: list[dict]) -> str:
    blocks = []
    for i, s in enumerate(sources, 1):
        blocks.append(
            f"[{i}] \"{s['title']}\" ({s['year']}) by {', '.join(s['authors']) or 'unknown'}"
            f"{' - ' + s['venue'] if s.get('venue') else ''}\n"
            f"Topics: {', '.join(s['topics'])} | Global citations: {s['citedBy']} | "
            f"Cited by {s['citedInCorpus']} papers in this graph\n"
            f"Key references: {'; '.join(s['keyReferences']) or 'n/a'}\n"
            f"<abstract>{s['abstract']}</abstract>")
    return "\n\n".join(blocks)


def research_answer(question: str, k: int = 8) -> dict:
    sources = retrieve(question, k)
    answer = llm.generate_text(RAG_SYSTEM, f"Question: {question}\n\nContext papers:\n\n{_context(sources)}")
    return {"question": question, "answer": answer, "sources": sources, "model": llm.last_model()}


def explain_paper(paper_id: str) -> dict | None:
    paper = paper_service.detail(paper_id)
    if not paper:
        return None
    rel = paper_service.related(paper_id, limit=5)

    def titles(items):
        return "\n".join(f"- {x['title']} ({x['year']})" for x in items) or "- none"

    prompt = (
        f"Focal paper: \"{paper['title']}\" ({paper['year']})\n"
        f"Topics: {', '.join(t['name'] for t in paper['topics'])}\n"
        f"<abstract>{(paper.get('abstract') or '')[:1500]}</abstract>\n\n"
        f"Semantically similar papers:\n{titles(rel['similar'])}\n\n"
        f"Papers sharing references (bibliographic coupling):\n{titles(rel['coupled'])}\n\n"
        f"Papers frequently co-cited with it:\n{titles(rel['cocited'])}\n\n"
        f"Papers it cites:\n{titles(rel['cites'])}\n\n"
        f"Papers citing it:\n{titles(rel['citedBy'])}"
    )
    return {"paper_id": paper_id, "explanation": llm.generate_text(EXPLAIN_SYSTEM, prompt)}
