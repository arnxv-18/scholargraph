"""Run every evaluation and write the measured results.

    python -m evaluation.run_all              # everything (Text-to-Cypher only if GEMINI_API_KEY is set)
    python -m evaluation.run_all --skip-llm   # no Gemini calls

Outputs: backend/data/eval_results.json (served to the UI) and docs/EVALUATION.md.
Nothing in these files is hand-written: every number comes from this script.
"""
from __future__ import annotations

import argparse
import json
import re
import statistics
import time
from datetime import UTC, datetime

from app.ai.cypher_guard import UnsafeQueryError, validate
from app.config import DATA_DIR, ROOT_DIR, get_settings
from app.db import run_read
from app.services import analytics, graph, papers

from . import graph_vs_sql
from .benchmark import SEMANTIC, TEXT2CYPHER


# ------------------------------------------------------------------ guard
def eval_guard() -> dict:
    from .guard_cases import SAFE, UNSAFE

    def ok(q):
        try:
            validate(q)
            return True
        except UnsafeQueryError:
            return False
    return {"safe_total": len(SAFE), "allowed": sum(ok(q) for q in SAFE),
            "unsafe_total": len(UNSAFE), "blocked": sum(not ok(q) for q in UNSAFE)}


# --------------------------------------------------------- semantic search
def _relevant_ids(substrings: list[str]) -> set[str]:
    rows = run_read("""
        MATCH (p:Paper)
        WHERE EXISTS { MATCH (p)-[:ABOUT]->(t:Topic) WHERE any(s IN $s WHERE toLower(t.name) CONTAINS s) }
           OR EXISTS { MATCH (p)-[:HAS_KEYWORD]->(k:Keyword) WHERE any(s IN $s WHERE k.name CONTAINS s) }
        RETURN p.id AS id""", {"s": [s.lower() for s in substrings]})
    return {r["id"] for r in rows}


def eval_semantic(k: int = 10) -> dict:
    per_query = []
    for query, subs in SEMANTIC:
        relevant = _relevant_ids(subs)
        sem = [p["id"] for p in papers.search(query, "semantic", limit=k)]
        kw = [p["id"] for p in papers.search(query, "keyword", limit=k)]
        per_query.append({
            "query": query, "relevant_in_corpus": len(relevant),
            "semantic_p_at_k": sum(i in relevant for i in sem) / k,
            "keyword_p_at_k": sum(i in relevant for i in kw) / k,
            "keyword_results": len(kw),
        })
    return {
        "k": k, "queries": len(per_query),
        "precision_at_k": round(statistics.mean(q["semantic_p_at_k"] for q in per_query), 3),
        "keyword_precision_at_k": round(statistics.mean(q["keyword_p_at_k"] for q in per_query), 3),
        "per_query": per_query,
    }


# --------------------------------------------------------- text-to-cypher
def _flatten(v) -> set[str]:
    out: set[str] = set()
    if isinstance(v, dict):
        for x in v.values():
            out |= _flatten(x)
    elif isinstance(v, (list, tuple)):
        for x in v:
            out |= _flatten(x)
    elif v is not None:
        out.add(str(v).strip().lower())
    return out


def eval_text2cypher(delay_s: float = 4.0) -> dict | None:
    if not get_settings().ai_enabled:
        return None
    from neo4j.exceptions import Neo4jError

    from app.ai import llm, text2cypher
    from app.ai.llm import LLMRateLimited
    from app.db import records_to_dicts

    details = []
    for question, gold_cypher in TEXT2CYPHER:
        gold = {str(r["answer"]).strip().lower() for r in run_read(gold_cypher) if r["answer"] is not None}
        entry = {"question": question, "gold_answers": len(gold)}
        for attempt in range(3):
            try:
                plan = text2cypher.generate_cypher(question)
                entry["model"] = llm.last_model()
                break
            except LLMRateLimited:
                time.sleep(30 * (attempt + 1))
        else:
            entry.update(valid=False, correct=False, error="rate limited")
            details.append(entry)
            continue
        entry["cypher"] = plan.cypher
        try:
            _, records = text2cypher.execute(plan.cypher)
            got = _flatten(records_to_dicts(records))
            hit = len(gold & got) / len(gold) if gold else float(not got)
            entry.update(valid=True, recall=round(hit, 3), correct=hit >= 0.8)
        except (UnsafeQueryError, Neo4jError) as e:
            entry.update(valid=False, correct=False, error=str(e)[:200])
        details.append(entry)
        print(f"  {len(details):2}/{len(TEXT2CYPHER)} valid={entry['valid']} correct={entry['correct']} "
              f"model={entry.get('model')} | {question[:60]}", flush=True)
        time.sleep(delay_s)  # stay within free-tier rate limits
    n = len(details)
    return {
        "model": ", ".join(sorted({d["model"] for d in details if d.get("model")})) or get_settings().gemini_model,
        "questions": n,
        "validity_rate": round(sum(d["valid"] for d in details) / n, 3),
        "execution_accuracy": round(sum(d["correct"] for d in details) / n, 3),
        "details": details,
    }


# ---------------------------------------------------------------- latency
# Parameters of the measurements; saved with the results so the report can quote them.
LATENCY_RUNS = 20
DEFAULT_SETTINGS = {"graph_vs_sql_runs": graph_vs_sql.RUNS, "graph_vs_sql_starts": graph_vs_sql.STARTS,
                    "latency_runs": LATENCY_RUNS}


def eval_latency(runs: int = LATENCY_RUNS) -> list[dict]:
    a = graph.search_entities("graph attention", ["Paper"], 1)[0]
    b = graph.search_entities("yoshua bengio", ["Author"], 1)[0]
    pid = a["id"]
    cases = {
        "Full-text entity search": lambda: graph.search_entities("graph neural"),
        "Neighbourhood (1 hop, up to 60 nodes)": lambda: graph.neighborhood(a["eid"]),
        "Shortest paths between two entities": lambda: graph.find_paths(a["eid"], b["eid"]),
        "Semantic search (embed + vector index)": lambda: papers.search("graph based recommendation", "semantic"),
        "Related papers (5 graph queries)": lambda: papers.related(pid),
        "Dashboard overview": analytics.overview,
        "Louvain clusters summary": analytics.communities,
    }
    out = []
    for name, fn in cases.items():
        fn()  # warm-up
        samples = []
        for _ in range(runs):
            t = time.perf_counter()
            fn()
            samples.append((time.perf_counter() - t) * 1000)
        samples.sort()
        out.append({"operation": name, "p50_ms": round(statistics.median(samples), 1),
                    "p95_ms": round(samples[int(0.95 * (len(samples) - 1))], 1)})
    return out


def graph_stats() -> dict:
    counts = {r["l"]: r["c"] for r in run_read("MATCH (n) RETURN labels(n)[0] AS l, count(*) AS c")}
    rels = {r["t"]: r["c"] for r in run_read("MATCH ()-[r]->() RETURN type(r) AS t, count(*) AS c")}
    no_author = run_read("MATCH (p:Paper) WHERE NOT (p)<-[:WROTE]-() RETURN count(p) AS c")[0]["c"]
    isolated = run_read("MATCH (p:Paper) WHERE NOT (p)-[:CITES]-() RETURN count(p) AS c")[0]["c"]
    ingest = json.loads((DATA_DIR / "ingest_stats.json").read_text()) if (DATA_DIR / "ingest_stats.json").exists() else None
    return {"nodes": counts, "relationships": rels, "papers_without_authors": no_author,
            "papers_without_citation_links": isolated, "ingest": ingest}


# ---------------------------------------------------------------- report
def _miss_reason(d: dict) -> str:
    """A short, factual explanation of why a generated query missed the reference answers."""
    if not d.get("valid"):
        return "The query was rejected or failed to run."
    m = re.search(r"LIMIT\s+(\d+)\s*$", d.get("cypher", "").strip(), re.IGNORECASE)
    found = d.get("recall", 0) * d["gold_answers"]
    if m and d["gold_answers"] > int(m.group(1)) and found >= 0.9 * int(m.group(1)):
        return (f"The query is correct in form, but it returned at most {m.group(1)} rows while the full answer "
                f"has {d['gold_answers']}, so the list was cut off.")
    if re.search(r"title\)?\s+CONTAINS", d.get("cypher", ""), re.IGNORECASE):
        extra = (f" Their results filled the {m.group(1)}-row limit before all the reference answers were returned."
                 if m and d["gold_answers"] > int(m.group(1)) - 5 else "")
        return "The title was matched with CONTAINS, which also picked up papers with similar titles." + extra
    return "The query returned a different set of results from the reference query."


def write_markdown(r: dict) -> None:
    date = r["generated_at"].split(" ")[0]
    cfg = {**DEFAULT_SETTINGS, **r.get("settings", {})}
    L = ["# ScholarGraph: Evaluation Results", "",
         f"These results were produced by `python -m evaluation.run_all` (in `backend/`) on {date}. Running the "
         "command again regenerates this file from new measurements.", ""]

    g = r["graph"]
    L += ["## 1. The graph", "", "| Node type | Count |", "|---|---:|"]
    L += [f"| {k} | {v:,} |" for k, v in sorted(g["nodes"].items(), key=lambda x: -x[1])]
    L += ["", "| Relationship | Count |", "|---|---:|"]
    L += [f"| {k} | {v:,} |" for k, v in sorted(g["relationships"].items(), key=lambda x: -x[1])]
    if g["ingest"]:
        b, a = g["ingest"]["before_expansion"], g["ingest"]["after_expansion"]
        L += ["", "Citation expansion added the works cited by at least three of the seed papers:", "",
              "| | Papers | Citation links within the data set |", "|---|---:|---:|",
              f"| Before expansion | {b['papers']:,} | {b['internal_citations']:,} |",
              f"| After expansion | {a['papers']:,} | {a['internal_citations']:,} |"]
    L += ["", f"{g['papers_without_authors']} papers have no author information in OpenAlex, and "
              f"{g['papers_without_citation_links']} papers are not linked by citation to any other paper in the data set.", ""]

    s = r["semantic_search"]
    L += ["## 2. Semantic search", "",
          f"{s['queries']} plain-language queries were run through semantic search and through BM25 keyword search. A "
          "result counts as relevant if OpenAlex has tagged the paper with a matching topic or keyword. These tags are "
          "assigned by OpenAlex, independently of the embeddings used for the search.", "",
          f"| Method | Relevant results in the top {s['k']} |", "|---|---:|",
          f"| Semantic search (all-MiniLM-L6-v2 embeddings and a vector index) | {s['precision_at_k']:.1%} |",
          f"| Keyword search (BM25 over titles and abstracts) | {s['keyword_precision_at_k']:.1%} |", "",
          "<details><summary>Results for each query</summary>", "", "| Query | Semantic | Keyword |", "|---|---:|---:|"]
    L += [f"| {q['query']} | {q['semantic_p_at_k']:.0%} | {q['keyword_p_at_k']:.0%} |" for q in s["per_query"]]
    L += ["", "</details>", ""]

    t = r["text_to_cypher"]
    L += ["## 3. Generating Cypher from plain-English questions", ""]
    if t:
        n_ok = round(t["execution_accuracy"] * t["questions"])
        L += [f"The test set has {t['questions']} questions, each with a reference Cypher query written by hand "
              "(`backend/evaluation/benchmark.py`). A generated query passes when its results contain at least 80% "
              "of the reference answers. This measures the query results only: extra results are not penalised, and the "
              f"written answer is not graded. Models used: {t['model']}.", "",
              "| Measure | Result |", "|---|---:|",
              f"| Queries that passed the read-only check and ran without error | {t['validity_rate']:.1%} |",
              f"| Questions whose query returned at least 80% of the reference answers | {n_ok} of {t['questions']} "
              f"({t['execution_accuracy']:.1%}) |", "",
              "<details><summary>Results for each question</summary>", "",
              "| Question | Valid | Reference answers found | Passed |", "|---|:-:|---:|:-:|"]
        yn = {True: "yes", False: "no"}
        L += [f"| {d['question']} | {yn[d['valid']]} | {d.get('recall', 0):.0%} | {yn[d['correct']]} |"
              for d in t["details"]]
        L += ["", "</details>", ""]
        misses = [d for d in t["details"] if not d["correct"]]
        if t.get("replayed_note"):
            L += [t["replayed_note"], ""]
        if misses:
            L += ["The questions that did not pass, with the generated query and the reason:", ""]
            for d in misses:
                L += [f"**{d['question']}** ({d.get('recall', 0):.0%} of {d['gold_answers']} reference answers found). "
                      f"{_miss_reason(d)}", "",
                      "```cypher", (d.get("cypher") or d.get("error", "")).strip(), "```", ""]
    else:
        L += ["Not measured yet: this part needs a Gemini API key in `.env`.", ""]

    gd = r["guard"]
    L += ["## 4. Read-only safety", "",
          f"The validator rejected {gd['blocked']} of {gd['unsafe_total']} unsafe or malformed test queries "
          f"(writes, deletes, APOC, GDS and DBMS procedures, multiple statements, `LOAD CSV` and others) "
          f"and accepted {gd['allowed']} of "
          f"{gd['safe_total']} safe ones. As a second safeguard, queries run in a read-only transaction; "
          "`tests/test_graph_integrity.py` confirms that Neo4j refuses a write inside one. Each query is also limited to "
          f"{cfg['query_timeout_s']:g} seconds and {cfg['max_query_rows']} rows.", ""]

    same = all(q["results_identical"] for q in r["graph_vs_relational"])
    L += ["## 5. Graph database compared with a relational database", "",
          "The same papers, authors, authorship and citation data were loaded into normalised SQLite tables, and four "
          "multi-hop questions were written in both Cypher and SQL. "
          + ("Both databases returned identical results for every query. " if same else
             "Warning: the two databases returned different results for at least one query (see the table). ")
          + f"Times are medians over {cfg['graph_vs_sql_starts']} well-connected starting points, each run "
          f"{cfg['graph_vs_sql_runs']} times. The Neo4j client time "
          "includes the network round trip to the database server; the Neo4j engine time is the server's own measurement, "
          "reported in whole milliseconds. SQLite runs inside the same process.", "",
          "| Query | Same results | Average result size | Neo4j client (ms) | Neo4j engine (ms) | SQLite (ms) "
          "| Cypher lines | SQL lines | SQL joins |",
          "|---|:-:|---:|---:|---:|---:|---:|---:|---:|"]
    L += [f"| {q['name']} | {'yes' if q['results_identical'] else 'no'} | {q['avg_result_size']} | {q['neo4j_ms']} | "
          f"{q['neo4j_server_ms']} | {q['sqlite_ms']} | {q['cypher_lines']} | {q['sql_lines']} | {q['sql_joins']} |"
          for q in r["graph_vs_relational"]]
    L += ["", f"At this size ({g['nodes'].get('Paper', 0):,} papers) both databases answer in a few milliseconds, "
          "and SQLite is faster because "
          "it avoids the network. The more important difference is in how the queries are written and how their cost grows. "
          "In SQL, each additional hop is another join of the authorship or citation table with itself, or a recursive "
          "query. In Cypher it is one more step in the pattern, which Neo4j answers by following stored links from the "
          "records already found. Whether, and at what size, this makes Neo4j faster was not measured here; it would need "
          "a much larger graph and is left as future work.", ""]
    L += ["## 6. Response times", "",
          "Times for the main operations, measured in the backend's service layer on a laptop "
          f"({cfg['latency_runs']} runs each).", "",
          "| Operation | Median (ms) | 95th percentile (ms) |", "|---|---:|---:|"]
    L += [f"| {x['operation']} | {x['p50_ms']} | {x['p95_ms']} |" for x in r["latency"]]
    L += ["", "Performance on graphs of different sizes was not measured."]
    docs = ROOT_DIR / "docs"
    (docs if docs.is_dir() else DATA_DIR).joinpath("EVALUATION.md").write_text("\n".join(L) + "\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--skip-llm", action="store_true")
    ap.add_argument("--report-only", action="store_true", help="re-render EVALUATION.md from saved results")
    args = ap.parse_args(argv)
    if args.report_only:
        write_markdown(json.loads((DATA_DIR / "eval_results.json").read_text()))
        return

    out_path = DATA_DIR / "eval_results.json"
    previous = json.loads(out_path.read_text()) if out_path.exists() else {}
    s = get_settings()
    r = {"generated_at": datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC"),
         "settings": {**DEFAULT_SETTINGS, "query_timeout_s": s.query_timeout_s, "max_query_rows": s.max_query_rows}}
    steps = [("graph", "graph stats", graph_stats), ("guard", "read-only validator", eval_guard),
             ("semantic_search", "semantic search", eval_semantic),
             ("graph_vs_relational", "graph vs relational", graph_vs_sql.run), ("latency", "latency", eval_latency)]
    for key, name, fn in steps:
        print(f"{name}…")
        r[key] = fn()
    if args.skip_llm:
        r["text_to_cypher"] = previous.get("text_to_cypher")
    else:
        print("text-to-cypher (Gemini)…")
        r["text_to_cypher"] = eval_text2cypher() or previous.get("text_to_cypher")
    out_path.write_text(json.dumps(r, indent=2))
    write_markdown(r)
    print(json.dumps({k: v for k, v in r.items() if k in ("guard",)}, indent=2))
    print(f"semantic P@10={r['semantic_search']['precision_at_k']} keyword P@10={r['semantic_search']['keyword_precision_at_k']}")
    for q in r["graph_vs_relational"]:
        print(f"  {q['name']:40} identical={q['results_identical']} neo4j={q['neo4j_ms']}ms "
              f"(server {q['neo4j_server_ms']}) sqlite={q['sqlite_ms']}ms")
    t2c = r["text_to_cypher"]
    print("text2cypher:", t2c["execution_accuracy"] if t2c else "not measured (no GEMINI_API_KEY)")
    print("wrote docs/EVALUATION.md and data/eval_results.json")


if __name__ == "__main__":
    main()
