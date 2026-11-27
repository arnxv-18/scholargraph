"""Natural language -> Cypher -> graph-grounded answer."""
from __future__ import annotations

import json
import time

from neo4j.exceptions import Neo4jError
from pydantic import BaseModel, Field

from ..config import get_settings
from ..db import extract_graph, records_to_dicts, run_read
from . import llm
from .cypher_guard import UnsafeQueryError, validate
from .prompts import ANSWER_SYSTEM, TEXT2CYPHER_SYSTEM


class CypherPlan(BaseModel):
    reasoning: str = Field(description="One sentence on which nodes/relationships answer the question")
    cypher: str = Field(description="A single read-only Cypher query")


def generate_cypher(question: str, feedback: str | None = None) -> CypherPlan:
    prompt = f"Question: {question}"
    if feedback:
        prompt += f"\n\nYour previous attempt failed. Fix it.\n{feedback}"
    return llm.generate_json(TEXT2CYPHER_SYSTEM, prompt, CypherPlan)


def _compact_rows(rows: list[dict], max_rows: int = 50, max_chars: int = 12000) -> str:
    """Shrink result rows before sending them to the LLM (drop long text, graph ids)."""
    def shrink(v):
        if isinstance(v, dict):
            if "properties" in v and "label" in v:  # a node
                props = {k: x for k, x in v["properties"].items() if k not in ("abstract", "seedQueries", "url")}
                return {"label": v["label"], **props}
            if "nodes" in v and "relationships" in v:  # a path
                return {"path": [shrink(n) for n in v["nodes"]],
                        "relationships": [r["type"] for r in v["relationships"]]}
            if "type" in v and "source" in v:  # a relationship
                return {"type": v["type"], **v.get("properties", {})}
            return {k: shrink(x) for k, x in v.items()}
        if isinstance(v, list):
            return [shrink(x) for x in v[:20]]
        if isinstance(v, str) and len(v) > 300:
            return v[:300] + "…"
        return v

    # add whole rows until the size budget is reached, so the JSON stays valid
    kept: list[str] = []
    size = 2
    for r in rows[:max_rows]:
        item = json.dumps(shrink(r), ensure_ascii=False, default=str)
        if size + len(item) + 1 > max_chars:
            break
        kept.append(item)
        size += len(item) + 1
    return "[" + ",".join(kept) + "]"


def execute(cypher: str):
    """Validate, then run read-only with a time limit and a hard cap on returned rows."""
    s = get_settings()
    guarded = validate(cypher, s.max_query_rows)
    records = run_read(guarded.cypher, timeout=s.query_timeout_s, max_rows=s.max_query_rows)
    return guarded.cypher, records


def to_result(cypher: str, records) -> dict:
    """The parts of a query result the UI shows: rows, column names and any graph."""
    rows = records_to_dicts(records)
    return {"cypher": cypher, "columns": list(records[0].keys()) if records else [], "rows": rows,
            "graph": extract_graph(records), "row_count": len(rows)}


def ask(question: str) -> dict:
    """Question -> Cypher -> rows -> answer, with one self-correction attempt."""
    attempts: list[dict] = []
    feedback = None
    started = time.perf_counter()
    for _ in range(2):
        plan = generate_cypher(question, feedback)
        try:
            cypher, records = execute(plan.cypher)
            break
        except UnsafeQueryError as e:
            attempts.append({"cypher": plan.cypher, "error": f"Rejected by guard: {e}"})
            feedback = f"Query:\n{plan.cypher}\nRejected: {e}. Write a read-only query."
        except Neo4jError as e:
            msg = getattr(e, "message", None) or str(e)
            attempts.append({"cypher": plan.cypher, "error": msg[:500]})
            feedback = f"Query:\n{plan.cypher}\nNeo4j error: {msg[:500]}"
    else:
        return {"question": question, "ok": False, "cypher": attempts[-1]["cypher"],
                "error": attempts[-1]["error"], "attempts": attempts, "rows": [],
                "columns": [], "graph": {"nodes": [], "edges": []},
                "answer": "I could not produce a valid query for this question. Try rephrasing it "
                          "with concrete names (authors, topics, paper titles)."}

    result = {"question": question, "ok": True, "reasoning": plan.reasoning, "attempts": attempts,
              **to_result(cypher, records)}
    result["answer"] = llm.generate_text(
        ANSWER_SYSTEM,
        f"Question: {question}\n\nCypher:\n{cypher}\n\nRows ({result['row_count']} total):\n{_compact_rows(result['rows'])}",
    )
    result["model"] = llm.last_model()
    # total time the user waited: query generation, execution and the written answer
    result["elapsed_ms"] = round((time.perf_counter() - started) * 1000)
    return result
