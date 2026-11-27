"""Graph vs relational: the same data in Neo4j and in normalised SQLite tables.

For each multi-hop query we check that both systems return the *same* result
set, then time them (median of N runs over several start nodes).

Note on fairness: SQLite runs in-process, Neo4j is reached over the Bolt
network protocol, so Neo4j timings include a client/server round trip.
"""
from __future__ import annotations

import sqlite3
import statistics
import time

from app.db import get_driver, run_read

SCHEMA = """
CREATE TABLE paper  (id TEXT PRIMARY KEY, title TEXT, year INT);
CREATE TABLE author (id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE wrote  (author_id TEXT, paper_id TEXT);
CREATE TABLE cites  (src TEXT, dst TEXT);
CREATE INDEX wrote_a ON wrote(author_id); CREATE INDEX wrote_p ON wrote(paper_id);
CREATE INDEX cites_s ON cites(src);       CREATE INDEX cites_d ON cites(dst);
"""

QUERIES = [
    {
        "name": "Co-authors (1 hop)",
        "start": "author",
        "cypher": """MATCH (a:Author {id: $id})-[:WROTE]->(:Paper)<-[:WROTE]-(c:Author)
WHERE c <> a
RETURN DISTINCT c.id AS id""",
        "sql": """SELECT DISTINCT w2.author_id
FROM wrote w1
JOIN wrote w2 ON w1.paper_id = w2.paper_id
WHERE w1.author_id = ? AND w2.author_id <> w1.author_id""",
    },
    {
        "name": "Co-authors of co-authors (2 hops)",
        "start": "author",
        "cypher": """MATCH (a:Author {id: $id})-[:WROTE]->(:Paper)<-[:WROTE]-(x:Author)
MATCH (x)-[:WROTE]->(:Paper)<-[:WROTE]-(c:Author)
WHERE c <> a
RETURN DISTINCT c.id AS id""",
        "sql": """SELECT DISTINCT w4.author_id
FROM wrote w1
JOIN wrote w2 ON w1.paper_id = w2.paper_id
JOIN wrote w3 ON w2.author_id = w3.author_id
JOIN wrote w4 ON w3.paper_id = w4.paper_id
WHERE w1.author_id = ? AND w2.author_id <> w1.author_id
  AND w4.author_id <> w3.author_id AND w4.author_id <> w1.author_id""",
    },
    {
        "name": "Papers reachable within 3 citation hops",
        "start": "paper",
        "cypher": """MATCH (p:Paper {id: $id})-[:CITES*1..3]->(q:Paper)
RETURN DISTINCT q.id AS id""",
        "sql": """WITH RECURSIVE reach(id, depth) AS (
  SELECT dst, 1 FROM cites WHERE src = ?
  UNION
  SELECT c.dst, r.depth + 1
  FROM cites c JOIN reach r ON c.src = r.id
  WHERE r.depth < 3
)
SELECT DISTINCT id FROM reach""",
    },
    {
        "name": "Co-cited papers (2 hops, aggregated)",
        "start": "paper",
        "cypher": """MATCH (p:Paper {id: $id})<-[:CITES]-(:Paper)-[:CITES]->(q:Paper)
WHERE q <> p
RETURN DISTINCT q.id AS id""",
        "sql": """SELECT DISTINCT c2.dst
FROM cites c1
JOIN cites c2 ON c1.src = c2.src
WHERE c1.dst = ? AND c2.dst <> c1.dst""",
    },
]


def build_sqlite() -> sqlite3.Connection:
    con = sqlite3.connect(":memory:")
    con.executescript(SCHEMA)
    con.executemany("INSERT INTO paper VALUES (?,?,?)",
                    [tuple(r.values()) for r in run_read("MATCH (p:Paper) RETURN p.id, p.title, p.year")])
    con.executemany("INSERT INTO author VALUES (?,?)",
                    [tuple(r.values()) for r in run_read("MATCH (a:Author) RETURN a.id, a.name")])
    con.executemany("INSERT INTO wrote VALUES (?,?)",
                    [tuple(r.values()) for r in run_read("MATCH (a:Author)-[:WROTE]->(p:Paper) RETURN a.id, p.id")])
    con.executemany("INSERT INTO cites VALUES (?,?)",
                    [tuple(r.values()) for r in run_read("MATCH (a:Paper)-[:CITES]->(b:Paper) RETURN a.id, b.id")])
    con.commit()
    return con


def _time(fn, runs: int) -> float:
    samples = []
    for _ in range(runs):
        t = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - t) * 1000)
    return statistics.median(samples)


def _neo4j_server_ms(cypher: str, params: dict, runs: int) -> float:
    """Server-side time reported by Neo4j (excludes the network round trip). Every row is
    fetched first, so the engine does the same work as in the client-timed runs."""
    samples = []
    with get_driver().session() as s:
        for _ in range(runs):
            result = s.run(cypher, params)
            result.fetch(10**9)
            summary = result.consume()
            samples.append(summary.result_available_after + summary.result_consumed_after)
    return statistics.median(samples)


RUNS = 15     # repetitions per start node
STARTS = 8    # number of well-connected start nodes per query


def run(runs: int = RUNS, starts: int = STARTS) -> list[dict]:
    con = build_sqlite()
    authors = [r["id"] for r in run_read(
        "MATCH (a:Author)-[:WROTE]->(p) WITH a, count(p) AS n ORDER BY n DESC LIMIT $k RETURN a.id AS id", {"k": starts})]
    papers = [r["id"] for r in run_read(
        "MATCH (p:Paper)-[:CITES]->() WITH p, count(*) AS n ORDER BY n DESC LIMIT $k RETURN p.id AS id", {"k": starts})]
    results = []
    for q in QUERIES:
        ids = authors if q["start"] == "author" else papers
        same = True
        neo_ms, neo_srv, sql_ms, sizes = [], [], [], []
        for sid in ids:
            neo = {r["id"] for r in run_read(q["cypher"], {"id": sid})}
            sql = {r[0] for r in con.execute(q["sql"], (sid,))}
            same &= neo == sql
            sizes.append(len(neo))
            neo_ms.append(_time(lambda c=q["cypher"], i=sid: run_read(c, {"id": i}), runs))
            neo_srv.append(_neo4j_server_ms(q["cypher"], {"id": sid}, runs))
            sql_ms.append(_time(lambda c=q["sql"], i=sid: con.execute(c, (i,)).fetchall(), runs))
        results.append({
            "name": q["name"],
            "results_identical": same,
            "avg_result_size": round(statistics.mean(sizes), 1),
            "neo4j_ms": round(statistics.median(neo_ms), 2),
            "neo4j_server_ms": round(statistics.median(neo_srv), 2),
            "sqlite_ms": round(statistics.median(sql_ms), 2),
            "cypher_lines": len(q["cypher"].strip().splitlines()),
            "sql_lines": len(q["sql"].strip().splitlines()),
            "sql_joins": q["sql"].upper().count("JOIN"),
            "cypher": q["cypher"],
            "sql": q["sql"],
        })
    return results
