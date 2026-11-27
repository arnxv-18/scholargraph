"""Download a focused research corpus from OpenAlex (free, open scholarly graph).

Usage:
    python -m ingest.fetch_openalex            # default topics, ~1,000 papers
    python -m ingest.fetch_openalex --per-topic 100

The result is cached in backend/data/openalex_works.json so the graph can be
rebuilt offline. A snapshot is committed with the repo.
"""
from __future__ import annotations

import argparse
import json
import time

import requests

from app.config import DATA_DIR, get_settings

API = "https://api.openalex.org/works"

# Research areas that make up the knowledge graph. They overlap on purpose so
# that the graph has cross-topic citations and authors.
DEFAULT_TOPICS = [
    "graph neural network",
    "knowledge graph",
    "graph database",
    "large language model",
    "retrieval augmented generation",
    "recommender system",
    "link prediction",
    "network embedding",
]

FIELDS = ",".join([
    "id", "doi", "display_name", "publication_year", "cited_by_count", "type",
    "authorships", "primary_location", "topics", "keywords",
    "referenced_works", "abstract_inverted_index",
])


def rebuild_abstract(inverted: dict[str, list[int]] | None) -> str:
    """OpenAlex stores abstracts as an inverted index {word: [positions]}."""
    if not inverted:
        return ""
    positions = [(pos, word) for word, idxs in inverted.items() for pos in idxs]
    return " ".join(word for _, word in sorted(positions))


def short_id(openalex_url: str | None) -> str | None:
    return openalex_url.rsplit("/", 1)[-1] if openalex_url else None


def normalize(work: dict) -> dict:
    """Keep only what the graph needs, in a flat, stable shape."""
    loc = work.get("primary_location") or {}
    src = loc.get("source") or {}
    authors = []
    for a in work.get("authorships", [])[:12]:  # cap mega-author papers
        author = a.get("author") or {}
        if not author.get("id"):
            continue
        authors.append({
            "id": short_id(author["id"]),
            "name": author.get("display_name"),
            "position": a.get("author_position"),
            "institutions": [
                {"id": short_id(i["id"]), "name": i.get("display_name"),
                 "country": i.get("country_code"), "type": i.get("type")}
                for i in a.get("institutions", []) if i.get("id")
            ],
        })
    return {
        "id": short_id(work["id"]),
        "doi": work.get("doi"),
        "title": work.get("display_name"),
        "year": work.get("publication_year"),
        "cited_by": work.get("cited_by_count", 0),
        "type": work.get("type"),
        "abstract": rebuild_abstract(work.get("abstract_inverted_index")),
        "venue": {"id": short_id(src.get("id")), "name": src.get("display_name"),
                  "type": src.get("type")} if src.get("id") else None,
        "authors": authors,
        "topics": [
            {"id": short_id(t["id"]), "name": t["display_name"], "score": t.get("score"),
             "subfield": (t.get("subfield") or {}).get("display_name"),
             "field": (t.get("field") or {}).get("display_name")}
            for t in work.get("topics", [])[:3]
        ],
        "keywords": [k["display_name"] for k in work.get("keywords", [])[:6]],
        "references": [short_id(r) for r in work.get("referenced_works", [])],
    }


def fetch_topic(query: str, per_topic: int, session: requests.Session) -> list[dict]:
    # Match the phrase in title/abstract only (plain `search` also matches full
    # text, which pulled in medicine/biology papers) and keep Computer Science.
    params = {
        "filter": f"title_and_abstract.search:{query},primary_topic.field.id:fields/17,"
                  "has_abstract:true,publication_year:2012-2025,type:article|preprint|review",
        "sort": "cited_by_count:desc",
        "per-page": min(per_topic, 200),
        "select": FIELDS,
    }
    return _get(session, params)


def _get(session: requests.Session, params: dict) -> list[dict]:
    key = get_settings().openalex_api_key
    if key:
        params = {**params, "api_key": key}
    for attempt in range(4):
        r = session.get(API, params=params, timeout=60)
        if r.status_code == 429:
            time.sleep(2 ** attempt)
            continue
        r.raise_for_status()
        return r.json()["results"]
    raise RuntimeError("OpenAlex rate-limited repeatedly")


def citation_stats(works: list[dict]) -> dict:
    ids = {w["id"] for w in works}
    internal = sum(1 for w in works for r in w["references"] if r in ids)
    total = sum(len(w["references"]) for w in works)
    return {"papers": len(works), "references": total, "internal_citations": internal}


def expand_citations(works: dict[str, dict], session: requests.Session,
                     min_cited_by: int = 3, max_new: int = 300) -> None:
    """1-hop citation expansion.

    Top-cited papers of a field rarely cite *each other* directly; they cite the
    same foundational works. We add the external works that are referenced by at
    least `min_cited_by` corpus papers, which connects the citation network.
    """
    counts: dict[str, int] = {}
    for w in works.values():
        for ref in w["references"]:
            if ref not in works:
                counts[ref] = counts.get(ref, 0) + 1
    candidates = sorted((c for c in counts.items() if c[1] >= min_cited_by),
                        key=lambda c: -c[1])[:max_new]
    print(f"  {len(candidates)} foundation works cited by >= {min_cited_by} corpus papers")
    ids = [c[0] for c in candidates]
    for i in range(0, len(ids), 50):
        batch = ids[i:i + 50]
        results = _get(session, {"filter": "openalex_id:" + "|".join(batch),
                                 "per-page": 50, "select": FIELDS})
        for w in results:
            n = normalize(w)
            if n["title"]:
                n["seed_queries"] = []
                n["expanded"] = True
                works.setdefault(n["id"], n)
        time.sleep(0.5)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--per-topic", type=int, default=150, help="papers per topic (OpenAlex returns at most 200 per page)")
    ap.add_argument("--topics", nargs="*", default=DEFAULT_TOPICS)
    ap.add_argument("--expand-only", action="store_true",
                    help="only run citation expansion on the existing snapshot")
    ap.add_argument("--min-cited-by", type=int, default=3)
    ap.add_argument("--max-new", type=int, default=300)
    args = ap.parse_args(argv)
    if not 1 <= args.per_topic <= 200:
        ap.error("--per-topic must be between 1 and 200")

    session = requests.Session()
    session.headers["User-Agent"] = "ScholarGraph/1.0 (academic research project)"
    out = DATA_DIR / "openalex_works.json"
    works: dict[str, dict] = {}

    if args.expand_only:
        works = {w["id"]: w for w in json.loads(out.read_text())}
        works = {k: w for k, w in works.items() if not w.get("expanded")}
    else:
        for q in args.topics:
            results = fetch_topic(q, args.per_topic, session)
            for w in results:
                n = normalize(w)
                if n["title"] and n["abstract"]:
                    n.setdefault("seed_queries", [])
                    works.setdefault(n["id"], n)["seed_queries"].append(q)
            print(f"  {q!r:35} -> {len(results):4} works (unique total: {len(works)})")
            time.sleep(0.5)

    before = citation_stats(list(works.values()))
    expand_citations(works, session, args.min_cited_by, args.max_new)
    after = citation_stats(list(works.values()))
    print(f"  before expansion: {before}")
    print(f"  after expansion:  {after}")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(list(works.values()), ensure_ascii=False))
    (DATA_DIR / "ingest_stats.json").write_text(
        json.dumps({"before_expansion": before, "after_expansion": after}, indent=2))
    print(f"Saved {len(works)} papers to {out}")


if __name__ == "__main__":
    main()
