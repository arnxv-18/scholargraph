"""Graph exploration: entity search, neighbourhoods and multi-hop paths."""
from __future__ import annotations

import re

from ..db import extract_graph, node_to_dict, records_to_dicts, run_read

ENTITY_LABELS = ("Paper", "Author", "Topic", "Institution", "Venue", "Keyword")
# Relationship types used when looking for connections between two entities.
# SIMILAR_TO is a derived (AI) edge and HAS_KEYWORD creates very generic shortcuts.
PATH_RELS = "WROTE|CITES|ABOUT|PUBLISHED_IN|AFFILIATED_WITH|COAUTHOR"

_LUCENE_SPECIAL = re.compile(r'([+\-&|!(){}\[\]^"~*?:\\/])')


def lucene_query(text: str, operator: str = "AND") -> str:
    """Escape user text; AND + prefix match on the last word suits autocomplete,
    OR gives classic BM25 ranking for free-text keyword search."""
    # lower-case so that words such as AND / OR / NOT are searched for, not read as operators
    words = [_LUCENE_SPECIAL.sub(r"\\\1", w.lower()) for w in text.split() if w.strip()]
    if not words:
        return ""
    if operator == "OR":
        return " OR ".join(words)
    return " AND ".join(words[:-1] + [f"{words[-1]}*"])


def search_entities(q: str, labels: list[str] | None = None, limit: int = 15) -> list[dict]:
    query = lucene_query(q)
    if not query:
        return []
    labels = [name for name in (labels or ENTITY_LABELS) if name in ENTITY_LABELS]
    records = run_read("""
        CALL db.index.fulltext.queryNodes('entity_search', $q) YIELD node, score
        WITH node, score, labels(node)[0] AS label
        WHERE label IN $labels
        RETURN elementId(node) AS eid, label, coalesce(node.title, node.name) AS name,
               node.id AS id, node.year AS year,
               score * CASE label WHEN 'Paper' THEN 1.0 + log10(1 + coalesce(node.citedBy, 0)) / 5
                                  ELSE 1.0 END AS rank
        ORDER BY rank DESC LIMIT $limit
    """, {"q": query, "labels": labels, "limit": limit})
    return records_to_dicts(records)


def neighborhood(eid: str, limit: int = 60, include_similar: bool = True) -> dict:
    """The node plus its most relevant direct neighbours.

    Hub nodes (e.g. a popular topic) can have hundreds of neighbours, so we take
    the top-N per relationship type, ranked by importance.
    """
    records = run_read("""
        MATCH (n) WHERE elementId(n) = $eid
        CALL (n) {
          MATCH (n)-[r]-(m)
          WHERE $similar OR type(r) <> 'SIMILAR_TO'
          WITH r, m, type(r) AS t,
               coalesce(m.pagerank, 0) + coalesce(m.citedBy, 0) / 100000.0 AS importance
          ORDER BY importance DESC
          WITH t, collect({r: r, m: m})[..$per_type] AS items
          UNWIND items AS it
          RETURN it.r AS r, it.m AS m
        }
        RETURN n, r, m LIMIT $limit
    """, {"eid": eid, "limit": limit, "per_type": max(8, limit // 4), "similar": include_similar})
    if not records:
        node = run_read("MATCH (n) WHERE elementId(n) = $eid RETURN n", {"eid": eid})
        if not node:
            return {"nodes": [], "edges": []}
        return {"nodes": [node_to_dict(node[0]["n"])], "edges": []}
    return extract_graph(records)


def find_paths(source_eid: str, target_eid: str, max_hops: int = 6, max_paths: int = 5) -> dict:
    max_hops = max(1, min(max_hops, 8))
    records = run_read(f"""
        MATCH (a) WHERE elementId(a) = $source
        MATCH (b) WHERE elementId(b) = $target
        MATCH path = allShortestPaths((a)-[:{PATH_RELS}*..{max_hops}]-(b))
        RETURN path LIMIT $max_paths
    """, {"source": source_eid, "target": target_eid, "max_paths": max_paths}, timeout=20)
    graph = extract_graph(records)
    hops = len(records[0]["path"].relationships) if records else None
    return {**graph, "hops": hops, "paths": len(records)}


def node_details(eid: str) -> dict | None:
    records = run_read("""
        MATCH (n) WHERE elementId(n) = $eid
        OPTIONAL MATCH (n)-[r]-()
        WITH n, type(r) AS t, count(r) AS c
        RETURN n, collect({type: t, count: c}) AS degree
    """, {"eid": eid})
    if not records:
        return None
    node = node_to_dict(records[0]["n"])
    abstract = node["properties"].get("abstract")
    if abstract and len(abstract) > 600:
        node["properties"]["abstract"] = abstract[:600] + "…"
    node["degree"] = [d for d in records[0]["degree"] if d["type"]]
    return node
