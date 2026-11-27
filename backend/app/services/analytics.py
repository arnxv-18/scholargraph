"""Dashboard statistics and graph-algorithm results (read-only)."""
from __future__ import annotations

from ..db import records_to_dicts, run_read


def overview() -> dict:
    counts = {r["label"]: r["c"] for r in run_read(
        "MATCH (n) RETURN labels(n)[0] AS label, count(*) AS c")}
    rels = {r["t"]: r["c"] for r in run_read(
        "MATCH ()-[r]->() RETURN type(r) AS t, count(*) AS c")}
    years = records_to_dicts(run_read(
        "MATCH (p:Paper) WHERE p.year IS NOT NULL "
        "RETURN p.year AS year, count(*) AS papers ORDER BY year"))
    topics = records_to_dicts(run_read(
        "MATCH (t:Topic)<-[:ABOUT]-(p:Paper) "
        "RETURN t.name AS topic, count(p) AS papers ORDER BY papers DESC LIMIT 10"))
    countries = records_to_dicts(run_read(
        "MATCH (i:Institution)<-[:AFFILIATED_WITH]-(:Author)-[:WROTE]->(p:Paper) "
        "WHERE i.country IS NOT NULL "
        "RETURN i.country AS country, count(DISTINCT p) AS papers ORDER BY papers DESC LIMIT 10"))
    total_citations = run_read("MATCH (p:Paper) RETURN sum(p.citedBy) AS c")[0]["c"]
    return {
        "nodes": counts,
        "relationships": rels,
        "total_nodes": sum(counts.values()),
        "total_relationships": sum(rels.values()),
        "global_citations": total_citations,
        "papers_per_year": years,
        "top_topics": topics,
        "top_countries": countries,
    }


def influential_papers(limit: int = 15) -> list[dict]:
    return records_to_dicts(run_read("""
        MATCH (p:Paper)
        OPTIONAL MATCH (p)<-[:CITES]-(c:Paper)
        WITH p, count(c) AS internalCitations
        ORDER BY p.pagerank DESC LIMIT $limit
        RETURN p.id AS id, p.title AS title, p.year AS year, round(p.pagerank, 3) AS pagerank,
               p.citedBy AS citedBy, internalCitations
    """, {"limit": limit}))


def top_authors(limit: int = 15) -> list[dict]:
    return records_to_dicts(run_read("""
        MATCH (a:Author)-[:WROTE]->(p:Paper)
        WITH a, count(p) AS papers, sum(p.citedBy) AS citations
        ORDER BY a.pagerank DESC LIMIT $limit
        OPTIONAL MATCH (a)-[:AFFILIATED_WITH]->(i:Institution)
        WITH a, papers, citations, collect(i.name)[0] AS institution
        OPTIONAL MATCH (a)-[:COAUTHOR]-(co:Author)
        RETURN a.id AS id, a.name AS name, institution, papers, citations,
               count(co) AS coauthors, round(a.pagerank, 3) AS pagerank, a.community AS community
        ORDER BY pagerank DESC
    """, {"limit": limit}))


def communities(min_size: int = 8, limit: int = 12) -> list[dict]:
    """Louvain research clusters, labelled by their dominant topics."""
    return records_to_dicts(run_read("""
        MATCH (p:Paper) WHERE p.community IS NOT NULL
        WITH p.community AS community, collect(p) AS papers
        WHERE size(papers) >= $min_size
        WITH community, papers, size(papers) AS size
        ORDER BY size DESC LIMIT $limit
        CALL (papers) {
          UNWIND papers AS p
          MATCH (p)-[:ABOUT]->(t:Topic)
          WITH t, count(*) AS n ORDER BY n DESC LIMIT 3
          RETURN collect(t.name) AS topics
        }
        CALL (papers) {
          UNWIND papers AS p
          WITH p ORDER BY p.pagerank DESC LIMIT 3
          RETURN collect({id: p.id, title: p.title, year: p.year}) AS keyPapers
        }
        CALL (papers) {
          UNWIND papers AS p
          RETURN min(p.year) AS fromYear, max(p.year) AS toYear
        }
        RETURN community, size, topics, keyPapers, fromYear, toYear
        ORDER BY size DESC
    """, {"min_size": min_size, "limit": limit}))


def emerging_topics(split_year: int = 2022, min_recent: int = 5, limit: int = 8) -> list[dict]:
    """Topics whose share of papers grew most in recent years (a simple trend signal)."""
    return records_to_dicts(run_read("""
        MATCH (p:Paper) WHERE p.year IS NOT NULL
        WITH sum(CASE WHEN p.year >= $split THEN 1 ELSE 0 END) AS recentTotal,
             sum(CASE WHEN p.year < $split THEN 1 ELSE 0 END) AS earlierTotal
        MATCH (t:Topic)<-[:ABOUT]-(p:Paper) WHERE p.year IS NOT NULL
        WITH t, recentTotal, earlierTotal,
             sum(CASE WHEN p.year >= $split THEN 1 ELSE 0 END) AS recent,
             sum(CASE WHEN p.year < $split THEN 1 ELSE 0 END) AS earlier
        WHERE recent >= $min_recent
        WITH t, recent, earlier,
             toFloat(recent) / recentTotal AS recentShare,
             toFloat(earlier) / earlierTotal AS earlierShare
        RETURN t.name AS topic, recent, earlier,
               round(100 * recentShare, 1) AS recentSharePct,
               round(100 * earlierShare, 1) AS earlierSharePct,
               round(100 * (recentShare - earlierShare), 1) AS changePts
        ORDER BY changePts DESC LIMIT $limit
    """, {"split": split_year, "min_recent": min_recent, "limit": limit}))


def recent_papers(since: int = 2023, limit: int = 8) -> list[dict]:
    """Recently published papers that are already highly cited."""
    return records_to_dicts(run_read("""
        MATCH (p:Paper) WHERE p.year >= $since
        RETURN p.id AS id, p.title AS title, p.year AS year, p.citedBy AS citedBy,
               COLLECT { MATCH (a:Author)-[:WROTE]->(p) RETURN a.name LIMIT 3 } AS authors,
               COLLECT { MATCH (p)-[:ABOUT]->(t:Topic) RETURN t.name LIMIT 1 }[0] AS topic
        ORDER BY p.citedBy DESC LIMIT $limit
    """, {"since": since, "limit": limit}))
