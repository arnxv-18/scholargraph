"""Build the ScholarGraph knowledge graph in Neo4j.

Pipeline
  1. schema      - uniqueness constraints, full-text index
  2. load        - Papers, Authors, Institutions, Venues, Topics, Keywords
  3. citations   - (:Paper)-[:CITES]->(:Paper) inside the corpus
  4. embeddings  - Sentence-Transformer vectors + Neo4j vector index
  5. derived     - SIMILAR_TO (semantic) and COAUTHOR (collaboration) edges
  6. algorithms  - Graph Data Science: PageRank + Louvain communities

Usage:
    python -m ingest.build_graph            # full rebuild (wipes the database)
"""
from __future__ import annotations

import argparse
import json
import time

from app.config import DATA_DIR, get_settings
from app.db import get_driver

BATCH = 200


def chunks(items, size=BATCH):
    for i in range(0, len(items), size):
        yield items[i:i + size]


def run(cypher: str, **params):
    with get_driver().session() as s:
        return list(s.run(cypher, **params))


def step(title: str):
    print(f"\n==> {title}")
    return time.perf_counter()


# --------------------------------------------------------------------- schema
SCHEMA = [
    "CREATE CONSTRAINT paper_id IF NOT EXISTS FOR (n:Paper) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT author_id IF NOT EXISTS FOR (n:Author) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT inst_id IF NOT EXISTS FOR (n:Institution) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT venue_id IF NOT EXISTS FOR (n:Venue) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT topic_id IF NOT EXISTS FOR (n:Topic) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT keyword_name IF NOT EXISTS FOR (n:Keyword) REQUIRE n.name IS UNIQUE",
    "CREATE INDEX paper_year IF NOT EXISTS FOR (n:Paper) ON (n.year)",
    """CREATE FULLTEXT INDEX entity_search IF NOT EXISTS
       FOR (n:Paper|Author|Topic|Institution|Venue|Keyword) ON EACH [n.title, n.name]""",
    "CREATE FULLTEXT INDEX paper_text IF NOT EXISTS FOR (p:Paper) ON EACH [p.title, p.abstract]",
]

LOAD_PAPERS = """
UNWIND $rows AS row
MERGE (p:Paper {id: row.id})
SET p.title = row.title, p.abstract = row.abstract, p.year = row.year,
    p.doi = row.doi, p.citedBy = row.cited_by, p.type = row.type,
    p.url = 'https://openalex.org/' + row.id, p.seedQueries = row.seed_queries,
    p.expanded = coalesce(row.expanded, false)
WITH p, row
FOREACH (v IN CASE WHEN row.venue IS NULL THEN [] ELSE [row.venue] END |
  MERGE (ve:Venue {id: v.id}) SET ve.name = v.name, ve.type = v.type
  MERGE (p)-[:PUBLISHED_IN]->(ve))
FOREACH (t IN row.topics |
  MERGE (tp:Topic {id: t.id}) SET tp.name = t.name, tp.subfield = t.subfield, tp.field = t.field
  MERGE (p)-[r:ABOUT]->(tp) SET r.score = t.score)
FOREACH (k IN row.keywords |
  MERGE (kw:Keyword {name: toLower(k)})
  MERGE (p)-[:HAS_KEYWORD]->(kw))
FOREACH (a IN row.authors |
  MERGE (au:Author {id: a.id}) SET au.name = a.name
  MERGE (au)-[w:WROTE]->(p) SET w.position = a.position
  FOREACH (i IN a.institutions |
    MERGE (inst:Institution {id: i.id})
    SET inst.name = i.name, inst.country = i.country, inst.type = i.type
    MERGE (au)-[:AFFILIATED_WITH]->(inst)))
"""

LOAD_CITATIONS = """
UNWIND $rows AS row
MATCH (src:Paper {id: row.id})
UNWIND row.references AS ref
MATCH (dst:Paper {id: ref})
MERGE (src)-[:CITES]->(dst)
"""


def load(papers: list[dict]):
    t = step("Schema")
    run("MATCH (n) CALL (n) { DETACH DELETE n } IN TRANSACTIONS OF 5000 ROWS")
    for stmt in SCHEMA:
        run(stmt)
    print(f"    done in {time.perf_counter() - t:.1f}s")

    t = step(f"Loading {len(papers)} papers + authors, institutions, venues, topics")
    for batch in chunks(papers):
        run(LOAD_PAPERS, rows=batch)
    print(f"    done in {time.perf_counter() - t:.1f}s")

    t = step("Citations (only between papers in the corpus)")
    for batch in chunks([{"id": p["id"], "references": p["references"]} for p in papers]):
        run(LOAD_CITATIONS, rows=batch)
    n = run("MATCH ()-[r:CITES]->() RETURN count(r) AS c")[0]["c"]
    print(f"    {n} CITES edges in {time.perf_counter() - t:.1f}s")


def embed(papers: list[dict]):
    from sentence_transformers import SentenceTransformer

    s = get_settings()
    t = step(f"Embeddings with {s.embedding_model}")
    model = SentenceTransformer(s.embedding_model)
    texts = [f"{p['title']}. {p['abstract'][:1500]}" for p in papers]
    vectors = model.encode(texts, batch_size=64, show_progress_bar=True, normalize_embeddings=True)
    rows = [{"id": p["id"], "v": v.tolist()} for p, v in zip(papers, vectors, strict=True)]
    for batch in chunks(rows, 500):
        run("UNWIND $rows AS r MATCH (p:Paper {id: r.id}) "
            "CALL db.create.setNodeVectorProperty(p, 'embedding', r.v)", rows=batch)
    run(f"""CREATE VECTOR INDEX paper_embedding IF NOT EXISTS FOR (p:Paper) ON p.embedding
            OPTIONS {{indexConfig: {{`vector.dimensions`: {s.embedding_dim},
                                     `vector.similarity_function`: 'cosine'}}}}""")
    run("CALL db.awaitIndexes(300)")
    print(f"    done in {time.perf_counter() - t:.1f}s")


def derived_edges(k: int = 6, min_score: float = 0.80):
    t = step("SIMILAR_TO edges (top-k nearest neighbours in embedding space)")
    ids = [r["id"] for r in run("MATCH (p:Paper) WHERE p.embedding IS NOT NULL RETURN p.id AS id")]
    for batch in chunks(ids, 100):
        run("""
        UNWIND $ids AS pid
        MATCH (p:Paper {id: pid})
        CALL db.index.vector.queryNodes('paper_embedding', $k, p.embedding) YIELD node, score
        WITH p, node, score WHERE node <> p AND score >= $min
        MERGE (p)-[s:SIMILAR_TO]-(node) SET s.score = round(score, 4)   // undirected MERGE: one edge per pair
        """, ids=batch, k=k + 1, min=min_score)
    n = run("MATCH ()-[r:SIMILAR_TO]->() RETURN count(r) AS c")[0]["c"]
    print(f"    {n} SIMILAR_TO edges")

    t = step("COAUTHOR edges (weighted by shared papers)")
    run("""
    MATCH (a1:Author)-[:WROTE]->(p:Paper)<-[:WROTE]-(a2:Author)
    WHERE a1.id < a2.id
    WITH a1, a2, count(p) AS shared
    MERGE (a1)-[c:COAUTHOR]-(a2) SET c.weight = shared
    """)
    n = run("MATCH ()-[r:COAUTHOR]->() RETURN count(r) AS c")[0]["c"]
    print(f"    {n} COAUTHOR edges in {time.perf_counter() - t:.1f}s")


def algorithms():
    t = step("Graph Data Science: PageRank + Louvain")
    for g in ("citations", "coauthors", "similarity"):
        run("CALL gds.graph.drop($g, false) YIELD graphName RETURN graphName", g=g)

    # Influence of a paper inside the citation network
    run("CALL gds.graph.project('citations', 'Paper', 'CITES')")
    run("CALL gds.pageRank.write('citations', {writeProperty: 'pagerank', maxIterations: 40})")

    # Influence + research groups in the collaboration network
    run("""CALL gds.graph.project('coauthors', 'Author',
           {COAUTHOR: {orientation: 'UNDIRECTED', properties: 'weight'}})""")
    run("CALL gds.pageRank.write('coauthors', {writeProperty: 'pagerank', relationshipWeightProperty: 'weight'})")
    run("CALL gds.louvain.write('coauthors', {writeProperty: 'community', relationshipWeightProperty: 'weight'})")

    # Research clusters of papers (semantic similarity + citations)
    run("""CALL gds.graph.project('similarity', 'Paper',
           {SIMILAR_TO: {orientation: 'UNDIRECTED', properties: 'score'},
            CITES: {orientation: 'UNDIRECTED', properties: {score: {defaultValue: 0.85}}}})""")
    run("CALL gds.louvain.write('similarity', {writeProperty: 'community', relationshipWeightProperty: 'score'})")

    for g in ("citations", "coauthors", "similarity"):
        run("CALL gds.graph.drop($g, false) YIELD graphName RETURN graphName", g=g)
    print(f"    done in {time.perf_counter() - t:.1f}s")


def summary():
    print("\n==> Graph summary")
    for r in run("MATCH (n) RETURN labels(n)[0] AS label, count(*) AS c ORDER BY c DESC"):
        print(f"    {r['label']:12} {r['c']:6}")
    for r in run("MATCH ()-[r]->() RETURN type(r) AS t, count(*) AS c ORDER BY c DESC"):
        print(f"    {r['t']:16} {r['c']:6}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--algorithms-only", action="store_true", help="only re-run the GDS algorithms")
    args = ap.parse_args(argv)
    if args.algorithms_only:
        algorithms()
        summary()
        return

    path = DATA_DIR / "openalex_works.json"
    if not path.exists():
        raise SystemExit(f"{path} not found - run `python -m ingest.fetch_openalex` first")
    papers = json.loads(path.read_text())

    load(papers)
    embed(papers)
    derived_edges()
    algorithms()
    summary()
    get_driver().close()


if __name__ == "__main__":
    main()
