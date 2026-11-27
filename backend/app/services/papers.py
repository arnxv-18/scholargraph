"""Paper search, detail and related-paper discovery."""
from __future__ import annotations

from ..ai.embeddings import embed
from ..db import records_to_dicts, run_read
from .graph import lucene_query

PAPER_CARD = """
  p.id AS id, p.title AS title, p.year AS year, p.citedBy AS citedBy,
  round(coalesce(p.pagerank, 0), 3) AS pagerank,
  COLLECT {{ MATCH (a:Author)-[w:WROTE]->(p) RETURN a.name ORDER BY
             CASE w.position WHEN 'first' THEN 0 WHEN 'middle' THEN 1 ELSE 2 END LIMIT 4 }} AS authors,
  COUNT {{ (:Author)-[:WROTE]->(p) }} AS authorCount,
  COLLECT {{ MATCH (p)-[:ABOUT]->(t:Topic) RETURN t.name LIMIT 3 }} AS topics,
  COLLECT {{ MATCH (p)-[:PUBLISHED_IN]->(v:Venue) RETURN v.name }}[0] AS venue,
  CASE WHEN size(coalesce(p.abstract, '')) > 320
       THEN substring(p.abstract, 0, 320) + '…' ELSE p.abstract END AS snippet,
  {extra}
"""


def _card(extra: str = "null AS _") -> str:
    return PAPER_CARD.format(extra=extra)


# How results are ordered when the user picks a sort other than relevance.
_SORT_KEYS = {"citations": "citedBy DESC", "year": "year DESC, citedBy DESC"}


def search(q: str, mode: str = "semantic", year_from: int | None = None,
           year_to: int | None = None, topic: str | None = None, limit: int = 20,
           sort: str = "relevance") -> list[dict]:
    """Paper search. Without a query the whole graph is listed (by PageRank or the chosen
    sort); with a query the `limit` most relevant papers are found first and then sorted."""
    filters = """
      WHERE ($year_from IS NULL OR p.year >= $year_from)
        AND ($year_to IS NULL OR p.year <= $year_to)
        AND ($topic IS NULL OR EXISTS {
              MATCH (p)-[:ABOUT]->(t:Topic) WHERE toLower(t.name) CONTAINS toLower($topic) })
    """
    params = {"year_from": year_from, "year_to": year_to, "topic": topic or None, "limit": limit}

    resort = f"ORDER BY {_SORT_KEYS[sort]}" if sort in _SORT_KEYS else ""
    if not q.strip():
        order = f"p.{_SORT_KEYS[sort]}".replace(", citedBy", ", p.citedBy") if sort in _SORT_KEYS else "p.pagerank DESC"
        cypher = f"MATCH (p:Paper) {filters} RETURN {_card('null AS score')} ORDER BY {order} LIMIT $limit"
    elif mode == "semantic":
        params["vec"] = embed(q)
        if year_from is None and year_to is None and not topic:
            # no filters: approximate nearest neighbours from the vector index. The index is
            # approximate, so ask it for more candidates than needed and keep the best `limit`.
            params["k"] = max(limit * 5, 50)
            source = "CALL db.index.vector.queryNodes('paper_embedding', $k, $vec) YIELD node AS p, score"
        else:
            # Filters first, then exact similarity over the matching papers only. Filtering
            # the index's global top results instead could leave nothing that matches.
            source = f"""MATCH (p:Paper) {filters}
            WITH p, vector.similarity.cosine(p.embedding, $vec) AS score"""
        cypher = f"""
            {source}
            WITH p, score ORDER BY score DESC LIMIT $limit
            RETURN {_card('round(score, 4) AS score')} {resort}"""
    else:
        # BM25 over title + abstract
        params["lq"] = lucene_query(q, "OR")
        cypher = f"""
            CALL db.index.fulltext.queryNodes('paper_text', $lq) YIELD node AS p, score
            WITH p, score {filters}
            WITH p, score ORDER BY score DESC LIMIT $limit
            RETURN {_card('round(score, 3) AS score')} {resort}"""
    return records_to_dicts(run_read(cypher, params))


def exists(paper_id: str) -> bool:
    return bool(run_read("MATCH (p:Paper {id: $id}) RETURN true AS ok", {"id": paper_id}))


def detail(paper_id: str) -> dict | None:
    records = run_read("""
        MATCH (p:Paper {id: $id})
        OPTIONAL MATCH (p)-[:PUBLISHED_IN]->(v:Venue)
        RETURN elementId(p) AS eid, p {.id, .title, .abstract, .year, .doi, .citedBy, .url,
                 .pagerank, .community, .expanded} AS paper,
               v.name AS venue,
               COLLECT { MATCH (a:Author)-[w:WROTE]->(p)
                         OPTIONAL MATCH (a)-[:AFFILIATED_WITH]->(i:Institution)
                         WITH a, w, collect(i.name)[0] AS inst
                         RETURN {id: a.id, name: a.name, institution: inst, position: w.position} } AS authors,
               COLLECT { MATCH (p)-[r:ABOUT]->(t:Topic) RETURN {name: t.name, field: t.field, score: r.score} } AS topics,
               COLLECT { MATCH (p)-[:HAS_KEYWORD]->(k) RETURN k.name } AS keywords,
               COUNT { (p)-[:CITES]->(:Paper) } AS citesCount,
               COUNT { (p)<-[:CITES]-(:Paper) } AS citedByCount
    """, {"id": paper_id})
    if not records:
        return None
    r = records_to_dicts(records)[0]
    return {**r.pop("paper"), **r}


def related(paper_id: str, limit: int = 8) -> dict:
    """Five ways the graph relates papers: similarity, coupling, co-citation, references, citations."""
    p = {"id": paper_id, "limit": limit}
    similar = run_read(f"""
        MATCH (src:Paper {{id: $id}})
        CALL db.index.vector.queryNodes('paper_embedding', $limit + 1, src.embedding) YIELD node AS p, score
        WITH p, score WHERE p <> src
        RETURN {_card('round(score, 3) AS score')} ORDER BY score DESC""", p)
    # Bibliographic coupling: both papers cite the same works.
    coupled = run_read(f"""
        MATCH (src:Paper {{id: $id}})-[:CITES]->(ref:Paper)<-[:CITES]-(p:Paper)
        WHERE p <> src
        WITH p, count(ref) AS score ORDER BY score DESC LIMIT $limit
        RETURN {_card('score')}""", p)
    # Co-citation: both papers are cited together by the same works.
    cocited = run_read(f"""
        MATCH (src:Paper {{id: $id}})<-[:CITES]-(citing:Paper)-[:CITES]->(p:Paper)
        WHERE p <> src
        WITH p, count(citing) AS score ORDER BY score DESC LIMIT $limit
        RETURN {_card('score')}""", p)
    cites = run_read(f"""
        MATCH (:Paper {{id: $id}})-[:CITES]->(p:Paper)
        RETURN {_card('null AS score')} ORDER BY p.pagerank DESC LIMIT $limit""", p)
    cited_by = run_read(f"""
        MATCH (:Paper {{id: $id}})<-[:CITES]-(p:Paper)
        RETURN {_card('null AS score')} ORDER BY p.citedBy DESC LIMIT $limit""", p)
    return {
        "similar": records_to_dicts(similar),
        "coupled": records_to_dicts(coupled),
        "cocited": records_to_dicts(cocited),
        "cites": records_to_dicts(cites),
        "citedBy": records_to_dicts(cited_by),
    }


def topics(limit: int = 60) -> list[str]:
    return [r["name"] for r in run_read(
        "MATCH (t:Topic)<-[:ABOUT]-(p) WITH t, count(p) AS n ORDER BY n DESC LIMIT $limit RETURN t.name AS name",
        {"limit": limit})]
