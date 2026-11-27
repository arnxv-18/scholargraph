# ScholarGraph

An AI-assisted knowledge graph of academic research, built on Neo4j. It connects papers, authors, institutions, venues, topics and citations, and lets you explore them visually, search by meaning with sentence embeddings, rank and cluster them with graph algorithms, and ask questions in plain English that Gemini translates into read-only Cypher queries.

![Overview page](docs/images/dashboard.png)

## Motivation

Search engines such as Google Scholar return a ranked list of papers. Many useful questions are about relationships instead, and a list does not answer them:

- Which researchers work on both graph neural networks and knowledge graphs, and how are they connected?
- Which papers does a sub-field build on, as opposed to which are simply cited a lot?
- How is one author indirectly connected to another?
- What research communities exist in a field, and what does each focus on?
- Which papers describe the same idea in different words?

ScholarGraph stores the research literature of one area as a property graph, so these questions become graph queries. The graph database is the core of the project. The language model is used only as an interface for querying the graph and explaining results.

## What it does

| Feature | How it works |
|---|---|
| Knowledge graph | 1,391 papers, 5,555 authors, 1,012 institutions and 16,489 citation links from OpenAlex, stored in Neo4j with 6 node types, 8 relationship types, uniqueness constraints, full-text and vector indexes |
| Graph Explorer | Interactive Cytoscape.js view of any entity's neighbourhood. Nodes can be inspected, expanded and filtered by type, and the shortest connection between any two entities can be traced (`allShortestPaths`) |
| Research Assistant: graph questions | Gemini translates a question into Cypher. The query passes a read-only validator, runs in a read transaction, and Gemini is instructed to write the answer from the returned rows only. The Cypher and the rows are shown with the answer |
| Research Assistant: literature questions | Papers are retrieved by embedding similarity, enriched with their graph context (authors, topics, citations), and the answer cites them by number |
| Paper search | Semantic search (Sentence-Transformers + Neo4j vector index) or BM25 keyword search, with year and topic filters applied through the graph |
| Related papers | Five signals per paper: embedding similarity, bibliographic coupling, co-citation, references and citations, plus an optional AI summary of the research context |
| Graph analytics | PageRank on the citation graph (influential papers) and on the co-authorship graph (central researchers); Louvain community detection for research clusters (Neo4j Graph Data Science) |
| Evaluation | Scripts that measure search precision, query-generation accuracy, validator safety, graph vs. SQL behaviour and latency ([docs/EVALUATION.md](docs/EVALUATION.md)) |

## AI and machine learning

| Component | What it is | Where it is used |
|---|---|---|
| Sentence-Transformer embeddings (all-MiniLM-L6-v2) | Applied machine learning with a pretrained neural network | Semantic paper search and the "similar papers" relationships |
| Gemini | Generative AI (a large language model) | Turning questions into Cypher, writing answers from query results, explaining a paper's related work |
| GraphRAG | Retrieval by embedding similarity, extended with graph context, followed by generation | Literature questions that cite their sources |
| PageRank and Louvain | Graph analytics | Influential papers, central researchers, research clusters |

The project uses pretrained models; it does not train or fine-tune a model of its own. The language model only writes queries and text: every query it writes is checked and run read-only, and the query is always shown next to the answer.

<table>
<tr>
<td><img src="docs/images/explorer.png" alt="Graph Explorer"/><br/><sub>Graph Explorer, neighbourhood of "Graph Attention Networks"</sub></td>
<td><img src="docs/images/assistant.png" alt="Research Assistant"/><br/><sub>Research Assistant, answer with its Cypher query and rows</sub></td>
</tr>
<tr>
<td><img src="docs/images/papers.png" alt="Paper search"/><br/><sub>Semantic paper search with relevance scores</sub></td>
<td><img src="docs/images/paper-detail.png" alt="Paper page"/><br/><sub>Paper page with graph metrics and related papers</sub></td>
</tr>
</table>

## Architecture

```mermaid
flowchart LR
  OA[(OpenAlex API)] --> F[fetch_openalex.py<br/>seed topics + citation expansion]
  F --> J[(JSON snapshot)] --> B[build_graph.py]
  B -->|MERGE, embeddings,<br/>SIMILAR_TO, COAUTHOR| N[(Neo4j 5<br/>+ GDS + APOC)]
  B -->|PageRank, Louvain| N
  subgraph API [FastAPI]
    S[analytics, graph, papers]
    AI[text2cypher, GraphRAG]
    G[Cypher validator<br/>read-only allow-list]
  end
  S --> N
  AI --> GM[Gemini] & G
  G -->|read transaction + timeout| N
  UI[React + Vite + Tailwind<br/>Cytoscape.js, Recharts] <-->|REST /api| API
```

### Graph schema

```
(:Author)-[:WROTE {position}]->(:Paper)-[:CITES]->(:Paper)
(:Author)-[:AFFILIATED_WITH]->(:Institution)
(:Paper)-[:ABOUT {score}]->(:Topic)
(:Paper)-[:PUBLISHED_IN]->(:Venue)
(:Paper)-[:HAS_KEYWORD]->(:Keyword)
(:Author)-[:COAUTHOR {weight}]-(:Author)     derived: number of shared papers
(:Paper)-[:SIMILAR_TO {score}]-(:Paper)      derived: embedding cosine similarity >= 0.80
```

Every node key has a uniqueness constraint. There are two full-text indexes (`entity_search` for names and titles, `paper_text` for titles and abstracts) and a 384-dimensional cosine vector index (`paper_embedding`). The graph algorithms write `pagerank` and `community` properties onto papers and authors.

The design is described in more detail in [docs/DESIGN.md](docs/DESIGN.md).

## Results

All numbers come from `python -m evaluation.run_all` and are reported in full in [docs/EVALUATION.md](docs/EVALUATION.md).

- Citation expansion: adding the works cited by at least three seed papers raised the number of citation links inside the corpus from 4,294 to 16,489.
- Semantic search: precision@10 of 91.7%, compared with 75.8% for BM25 keyword search (12 queries, relevance judged by OpenAlex topic labels).
- Query generation: on 22 benchmark questions with hand-written reference queries, every query Gemini generated was valid and ran safely, and 19 of 22 (86.4%) returned at least 80% of the reference answers. This measures the query results only: extra results are not penalised and the written answers are not graded. Two of the three misses were lists cut off by the default 25-row limit; in the third, the title match also picked up similarly titled papers, whose references filled the 25-row limit. The queries were generated with Gemini once; after a later fix to the graph they were replayed without calling Gemini again, and their results did not change.
- Validator: 25 of 25 unsafe or malformed queries rejected and 13 of 13 safe queries accepted. A test also confirms that Neo4j rejects writes inside the read transaction.
- Graph vs. SQL: Neo4j and SQLite return identical results on four multi-hop queries. At this size SQLite is faster (it runs in-process). The difference that matters is how each additional hop is expressed: one more pattern step in Cypher, one more self-join or a recursive CTE in SQL.

## Running it

### With Docker

```bash
cp .env.example .env          # add GEMINI_API_KEY to enable the AI features
docker compose up -d --build
docker compose run --rm backend python -m ingest.build_graph   # first run only, about a minute
```

`ingest.build_graph` deletes everything in the connected Neo4j database and then builds the graph from the data snapshot, so only point it at a database used for this project.

The app is then at http://localhost:3000, the API documentation at http://localhost:8000/api/docs, and Neo4j Browser at http://localhost:7474 (user `neo4j`, password `scholargraph`; change `NEO4J_PASSWORD` in `.env` for anything beyond local use). All ports are bound to your own machine only.

### For development

Requires Docker (for Neo4j), Python 3.12 or newer and Node 22 or newer.

```bash
cp .env.example .env
docker compose up -d neo4j

python3 -m venv .venv && .venv/bin/pip install -r backend/requirements-dev.txt
cd backend
../.venv/bin/python -m ingest.build_graph        # clears the database, then loads backend/data/openalex_works.json
../.venv/bin/uvicorn app.main:app --reload       # http://localhost:8000 (keeps this terminal busy)
```

Then, in a second terminal:

```bash
cd frontend && npm install && npm run dev        # http://localhost:5173
```

### Gemini API key

A free key from [Google AI Studio](https://aistudio.google.com/apikey) goes in `GEMINI_API_KEY` in `.env`. The default model is `gemini-3.8-flash`; `python -m app.ai.llm --list` (run in `backend/`) shows which models a key can use. Free-tier limits are small and vary by model and over time (during development one model allowed 20 requests a day), and each graph question uses at least two model calls: one to write the query and one to write the answer. When one model's quota runs out, the app moves on to the models listed in `GEMINI_FALLBACK_MODELS`. Temporary errors are retried, and each individual Gemini call times out after 45 seconds instead of hanging; with retries and fallbacks, a complete answer can take longer. Without a key, everything except the assistant and the "Explain with AI" button still works, including the read-only Cypher console.

### Refreshing the data

The repository includes an OpenAlex snapshot (`backend/data/openalex_works.json`), so no API calls are needed to build the graph. To download fresh data:

```bash
cd backend
../.venv/bin/python -m ingest.fetch_openalex      # 8 seed topics x 150 papers, then citation expansion
../.venv/bin/python -m ingest.build_graph
```

## Testing

```bash
cd backend
../.venv/bin/python -m pytest                   # unit and integration tests
../.venv/bin/ruff check .                       # lint
../.venv/bin/python -m evaluation.run_all       # regenerates docs/EVALUATION.md

cd ../frontend
npm run lint && npx tsc -b                      # lint and type-check
npm run test:e2e                                # Playwright browser tests (uses installed Google Chrome)
E2E_REAL_AI=1 npm run test:e2e                  # also run the two tests that call Gemini
```

There are 98 backend tests and 47 browser tests (two of which call Gemini and are opt-in), all passing at the time of writing. [docs/TESTING.md](docs/TESTING.md) lists what they cover, the problems found during testing and the known limitations.

## Read-only safety for generated queries

Generated Cypher is treated as untrusted input. It is executed only if it passes three layers:

1. A static validator (`backend/app/ai/cypher_guard.py`). It reads the query once from left to right, the way Cypher does, so quotes, comments and backtick-quoted names cannot hide a keyword, while a title containing "DELETE" is still accepted. It rejects write and admin clauses (including `INSERT`), multiple statements, the APOC, GDS and DBMS namespaces, and any procedure outside an allow-list (vector and full-text index queries), and it adds or reduces a `LIMIT`.
2. Execution in a read transaction, so Neo4j itself refuses writes.
3. A 15-second timeout, and a 200-row cap enforced by the database driver, so it also holds for queries such as `UNION` that a `LIMIT` cannot cover.

## Why a graph database

- Relationships are stored as direct links between records, so a query follows them from one record to the next instead of matching keys across tables. In SQL, each hop is another join.
- Multi-hop questions are a single pattern: co-authors of co-authors is one `MATCH` in Cypher and a four-way self-join in SQL; `[:CITES*1..3]` replaces a recursive CTE.
- PageRank and Louvain run on projections of the stored graph, without exporting data.
- Derived relationships (`SIMILAR_TO`, `COAUTHOR`) were added without schema migrations.

## Project structure

```
├── docker-compose.yml        Neo4j, backend and frontend
├── docs/                     DESIGN.md, EVALUATION.md, TESTING.md, screenshots
├── backend/
│   ├── app/
│   │   ├── main.py           FastAPI application and error handlers
│   │   ├── routers.py        REST endpoints under /api
│   │   ├── services/         analytics, graph exploration, papers
│   │   └── ai/               cypher_guard, text2cypher, rag, llm, embeddings, prompts
│   ├── ingest/               fetch_openalex.py, build_graph.py
│   ├── evaluation/           benchmark questions, graph vs. SQL, run_all.py
│   ├── tests/                pytest suite
│   └── data/                 OpenAlex snapshot and evaluation results
└── frontend/
    ├── src/api/              typed API client
    ├── src/components/       graph view, search box, shared UI
    ├── src/pages/            one file per screen
    └── e2e/                  Playwright tests
```

## Limitations

- The corpus is a focused slice of about 1,400 papers, not all of OpenAlex, and citation links exist only between papers in that slice.
- Topic labels come from OpenAlex's own classifier and are sometimes odd (many language-model papers are labelled "Topic Modeling").
- Generated queries can still misread an ambiguous question. The Cypher is always shown so it can be checked, and it can be copied into the Cypher console and adjusted.
- Neo4j Community Edition has no role-based access control, so read-only safety relies on the validator and read transactions.
- The free Gemini tier is rate-limited. When every configured model has reached its limit, the app says so and asks the user to try again later.
- In the Graph Explorer every node is labelled, so labels can overlap around nodes with many neighbours. Hovering over a node, zooming in or hiding a category in the legend makes them readable.

Possible extensions: benchmarks on larger graphs, importing a personal PDF library, and tracking how topics change over time.

## Acknowledgements

Data from [OpenAlex](https://openalex.org) (CC0). Built with Neo4j and Neo4j Graph Data Science, FastAPI, Sentence-Transformers, Google Gemini, React, Cytoscape.js, Recharts and Tailwind CSS.

## License

MIT
