"""Thin wrapper around the Neo4j Python driver."""
from __future__ import annotations

from functools import lru_cache
from typing import Any

from neo4j import Driver, GraphDatabase, unit_of_work
from neo4j.graph import Node, Path, Relationship

from .config import get_settings


@lru_cache
def get_driver() -> Driver:
    s = get_settings()
    return GraphDatabase.driver(s.neo4j_uri, auth=(s.neo4j_user, s.neo4j_password))


def run_read(cypher: str, params: dict[str, Any] | None = None, timeout: float | None = None,
             max_rows: int | None = None):
    """Run a query inside a READ transaction (Neo4j rejects any write inside it).

    `max_rows` stops reading results after that many records, whatever the query says.
    """
    @unit_of_work(timeout=timeout)
    def work(tx):
        result = tx.run(cypher, params or {})
        return result.fetch(max_rows) if max_rows is not None else list(result)

    with get_driver().session() as session:
        return session.execute_read(work)


def records_to_dicts(records) -> list[dict[str, Any]]:
    return [{k: serialize(v) for k, v in r.items()} for r in records]


# ---------------------------------------------------------------- serialization
HIDDEN_PROPS = {"embedding"}


def node_to_dict(n: Node) -> dict[str, Any]:
    props = {k: v for k, v in dict(n).items() if k not in HIDDEN_PROPS}
    label = next(iter(n.labels), "Node")
    return {
        "id": n.element_id,
        "label": label,
        "name": props.get("title") or props.get("name") or label,
        "properties": props,
    }


def rel_to_dict(r: Relationship) -> dict[str, Any]:
    return {
        "id": r.element_id,
        "source": r.start_node.element_id,
        "target": r.end_node.element_id,
        "type": r.type,
        "properties": dict(r),
    }


def serialize(value: Any) -> Any:
    """Convert driver values to JSON-friendly structures."""
    if isinstance(value, Node):
        return node_to_dict(value)
    if isinstance(value, Relationship):
        return rel_to_dict(value)
    if isinstance(value, Path):
        return {
            "nodes": [node_to_dict(n) for n in value.nodes],
            "relationships": [rel_to_dict(r) for r in value.relationships],
        }
    if isinstance(value, list):
        return [serialize(v) for v in value]
    if isinstance(value, dict):
        return {k: serialize(v) for k, v in value.items()}
    if hasattr(value, "iso_format"):
        return value.iso_format()
    return value


def extract_graph(records) -> dict[str, list]:
    """Collect every node / relationship / path found in a result into a graph."""
    nodes: dict[str, dict] = {}
    edges: dict[str, dict] = {}

    def visit(v: Any):
        if isinstance(v, Node):
            nodes.setdefault(v.element_id, node_to_dict(v))
        elif isinstance(v, Relationship):
            edges.setdefault(v.element_id, rel_to_dict(v))
            for n in (v.start_node, v.end_node):
                if n is not None and n.labels:
                    nodes.setdefault(n.element_id, node_to_dict(n))
        elif isinstance(v, Path):
            for n in v.nodes:
                visit(n)
            for r in v.relationships:
                visit(r)
        elif isinstance(v, list):
            for x in v:
                visit(x)
        elif isinstance(v, dict):
            for x in v.values():
                visit(x)

    for record in records:
        for v in record.values():
            visit(v)
    # drop edges whose endpoints we never saw as full nodes
    edge_list = [e for e in edges.values() if e["source"] in nodes and e["target"] in nodes]
    return {"nodes": list(nodes.values()), "edges": edge_list}
