# ScholarGraph: Design Document

This document describes the design of ScholarGraph: the problem it addresses, its architecture, the graph model, how the data is collected, and how the main features work. It was written before implementation and has been updated where the final system differs from the original plan. Measured results are reported separately in [EVALUATION.md](EVALUATION.md), and testing in [TESTING.md](TESTING.md).

## 1. Problem and objectives

Academic search engines such as Google Scholar, Semantic Scholar and arXiv answer a query with a ranked list of papers. Many of the questions researchers actually ask are about relationships, which a ranked list does not show:

- Which researchers work on both graph neural networks and knowledge graphs, and how are they connected?
- Which papers does a sub-field build on, as opposed to which papers are simply cited a lot overall?
- How is one author indirectly connected to another?
- What research communities exist within a field, and what does each one focus on?
- Which papers describe the same idea using different terminology?

Answering these today means reading many papers and tracing the connections by hand. The aim of ScholarGraph is to store a research area as a graph so that these questions can be answered directly.

The project has five objectives:

| Objective | How it is assessed |
|---|---|
| Model a research area as a property graph of papers, authors, institutions, venues, topics and citations | The schema in section 3, with integrity checks in the test suite |
| Reveal structure using graph algorithms: influence, communities and multi-hop paths | PageRank, Louvain and shortest-path queries working end to end |
| Allow non-specialists to query the graph in plain English without being able to change it | Share of benchmark questions whose generated query returns the expected answers; tests showing that writes are refused |
| Support search by meaning rather than exact keywords | Precision of semantic search on labelled queries, compared with keyword search |
| Show why a graph database suits this problem | The same data loaded into Neo4j and SQLite and compared on multi-hop queries |

A guiding principle throughout is that the graph database is the core of the system. The language model is an interface to the graph, used to translate questions and summarise results; it is not the product.

## 2. Architecture

The system has three parts: an offline ingestion pipeline that builds the graph, a FastAPI backend that queries it, and a React frontend.

```mermaid
flowchart LR
  subgraph Ingestion [Offline ingestion, Python]
    OA[(OpenAlex API)] --> F[fetch_openalex.py<br/>seed topics and citation expansion]
    F --> J[(openalex_works.json<br/>data snapshot)]
    J --> B[build_graph.py]
    B --> E[Sentence-Transformers<br/>all-MiniLM-L6-v2]
  end

  subgraph DB [Neo4j 5 with GDS and APOC]
    G[(Property graph)]
    VI[Vector index]
    FT[Full-text indexes]
  end

  B --> G
  E --> VI
  B -- PageRank, Louvain --> G

  subgraph API [FastAPI backend]
    R[REST endpoints] --> S[Services: statistics, graph, papers, analytics]
    R --> AI[Language model services]
    AI --> V[Cypher validator<br/>read-only allow-list]
    AI --> GM[Gemini API]
  end

  S --> G
  V --> G
  AI --> VI

  subgraph UI [React, Vite, Tailwind]
    D[Overview] & X[Graph Explorer<br/>Cytoscape.js] & A[Research Assistant] & P[Papers]
  end
  UI <--> R
```

### How a natural-language question is answered

1. The user types a question on the Research Assistant page.
2. The backend sends Gemini the graph schema, eight example questions with their Cypher queries, and the user's question. Gemini returns a JSON object containing a Cypher query and a one-sentence explanation of it.
3. The validator checks that the query only reads data (section 5.1) and adds or reduces its `LIMIT`.
4. Neo4j runs the query inside a read-only transaction with a time limit.
5. If Neo4j reports an error, the error message is sent back to Gemini once so that it can correct the query.
6. Gemini writes a short answer and is instructed to base it only on the rows that the query returned.
7. The page shows the answer together with the Cypher query, the result rows and, where the result contains nodes and relationships, a graph.

## 3. Graph model

### Nodes

| Label | Unique key | Main properties | Count |
|---|---|---|---:|
| `Paper` | `id` (OpenAlex work ID) | title, abstract, year, DOI, citation count, embedding (384 dimensions), PageRank, community, `expanded` flag | 1,391 |
| `Author` | `id` (OpenAlex author ID) | name, PageRank, community | 5,555 |
| `Institution` | `id` | name, country, type | 1,012 |
| `Venue` | `id` | name, type (journal, conference, repository) | 325 |
| `Topic` | `id` | name, subfield, field | 358 |
| `Keyword` | `name` | | 4,162 |

### Relationships

| Relationship | Meaning | Source |
|---|---|---|
| `(Author)-[:WROTE {position}]->(Paper)` | authorship, with author position | OpenAlex |
| `(Paper)-[:CITES]->(Paper)` | a citation between two papers in the graph | OpenAlex reference lists |
| `(Paper)-[:ABOUT {score}]->(Topic)` | the paper's top three topics | OpenAlex |
| `(Paper)-[:HAS_KEYWORD]->(Keyword)` | keywords assigned to the paper | OpenAlex |
| `(Paper)-[:PUBLISHED_IN]->(Venue)` | where the paper was published | OpenAlex |
| `(Author)-[:AFFILIATED_WITH]->(Institution)` | author affiliation | OpenAlex |
| `(Author)-[:COAUTHOR {weight}]-(Author)` | derived; the weight is the number of shared papers | computed |
| `(Paper)-[:SIMILAR_TO {score}]-(Paper)` | derived; cosine similarity of at least 0.80. Each paper links to up to six of its nearest neighbours, but because a link can also come from the other paper's choice, a paper can end up with more than six | computed from embeddings |

### Indexes and constraints

Every node key has a uniqueness constraint, which also serves as a lookup index. In addition there is a range index on `Paper.year`, a full-text index (`entity_search`) over paper titles and the names of authors, topics, institutions, venues and keywords, which supports search and autocomplete, a second full-text index (`paper_text`) over titles and abstracts for BM25 keyword search, and a 384-dimensional cosine vector index (`paper_embedding`) used for semantic search and for building the `SIMILAR_TO` relationships.

## 4. Data collection

Data comes from OpenAlex, an open catalogue of scholarly works released under CC0.

**Seed papers.** For each of eight related topics (graph neural networks, knowledge graphs, graph databases, large language models, retrieval-augmented generation, recommender systems, link prediction and network embedding), the fetch script requests the 150 most-cited works published between 2012 and 2025 that have an abstract. Results are restricted to works whose title or abstract mentions the topic and whose primary field is Computer Science. After removing duplicates this gives 1,092 papers.

The first version of the script used OpenAlex's general `search` parameter, which also matches the full text of a paper. More than half of the 608 papers it returned turned out to be from medicine and biology, for example cancer statistics. Restricting the match to title and abstract and filtering by field solved this; 98.6% of the final papers are in Computer Science.

**Citation expansion.** The most-cited papers in a field rarely cite each other directly. Instead, they cite the same earlier foundational work. Measured on the seed papers:

| | First snapshot (608 papers) | Final seed set (1,092 papers) |
|---|---:|---:|
| References in total | 81,720 | 88,305 |
| References to another paper in the set | 1,958 (2.4%) | 4,294 (4.9%) |

With so few internal links, PageRank and community detection would have little to work with. The script therefore finds works that are cited by at least three seed papers but are not yet in the set, fetches up to 300 of them in batches of 50, and adds them as papers marked `expanded = true`. After this step the graph contains 1,391 papers and 16,489 citation links.

**Snapshot.** All downloaded data is saved to `backend/data/openalex_works.json` and kept in the repository. Anonymous OpenAlex access has a small daily budget, so this allows anyone to rebuild the graph without contacting the API.

**Building the graph.** `build_graph.py` first deletes everything in the connected database, so it must only be pointed at a database used for this project. It then creates the constraints and indexes, loads papers and their related entities in batches using `UNWIND` and `MERGE` (so re-running it does not create duplicates), adds citations, computes embeddings, derives the `SIMILAR_TO` and `COAUTHOR` relationships, and finally runs the graph algorithms.

**Data quality.** Authors are identified by their OpenAlex ID rather than by name, which avoids merging different people who share a name. Papers with very long author lists are capped at twelve authors so that they do not dominate the co-authorship graph. Papers without an abstract are excluded from the seed set.

## 5. Main features

### 5.1 Natural-language questions

The prompt sent to Gemini contains the full schema with relationship directions, a set of rules (read-only queries, always use a `LIMIT`, return whole nodes when the user asks to see connections), and eight worked examples. Gemini's structured-output mode is used to request JSON with a query and an explanation, and the response is validated against that schema before it is used; a malformed response is reported as an error.

Because the query is written by a language model, it is treated as untrusted input and has to pass three independent checks before and during execution:

1. **Static validation.** The query is read once from left to right, the way Cypher itself reads it, so that string literals, comments and backtick-quoted names are recognised correctly. A paper title containing the word "DELETE" is therefore accepted, while a write hidden behind a comment or a quote is still found. The validator then rejects write and administrative clauses (`CREATE`, `INSERT`, `MERGE`, `DELETE`, `SET`, `REMOVE`, `DROP`, `LOAD CSV`, `FOREACH` and others), more than one statement, and any procedure call outside an allow-list containing only the vector and full-text index queries. The APOC, GDS and DBMS namespaces are blocked entirely, including when written in backticks.
2. **Read-only transaction.** The query runs in a read transaction, so Neo4j itself refuses any write that might get past the validator.
3. **Limits.** Each query has a 15-second time limit. The database driver stops reading after 200 rows, which also covers queries such as `UNION` where a final `LIMIT` would only apply to the last part; the validator adds or reduces a `LIMIT` as well, so that the database does not produce rows that would be thrown away.

An independent review of the code found four ways to get a write past an earlier version of the validator (for example by placing a quote inside a comment). In every case the read-only transaction still refused the write. The validator was rewritten as described above, and the cases are now part of the test suite.

Neo4j Community Edition has no role-based access control, so a separate read-only database user was not possible; the three checks above act as layered safeguards instead.

If a query fails, Neo4j's error message is passed back to Gemini once so it can correct the query. When the answer is written, Gemini receives the question and up to 50 result rows and is instructed to use only that data and to say so when nothing was found.

Free-tier limits on the Gemini API are small and differ between models (during development, one model allowed 20 requests a day), and each graph question needs at least two calls: one for the query and one for the answer. The backend therefore keeps a list of fallback models and moves to the next one when a model's quota is used up, retries temporary server errors, and stops waiting for any single Gemini call after 45 seconds. Because of retries and fallbacks, a complete answer can take longer than that.

### 5.2 Semantic search

A search query is embedded with the same Sentence-Transformer model used for the papers. Without filters, the closest papers are found through the vector index. With a year or topic filter, the filter is applied first and the matching papers are then ranked by exact cosine similarity; filtering the index's overall top results instead could leave nothing that matches a narrow filter. Keyword search uses BM25 over titles and abstracts. Neither needs a language model, so both work without a Gemini key.

### 5.3 Literature questions (GraphRAG)

For broader research questions, the eight papers closest to the question in embedding space are retrieved and enriched with their graph context: authors, topics, venue, how often they are cited within the graph, and their most influential references. Gemini then writes an answer that cites these papers by number, and each number links to the paper's page. Abstracts are passed to the model as quoted data, and the prompt tells it to ignore any instructions they might contain.

### 5.4 Graph algorithms

The algorithms are run with Neo4j Graph Data Science on in-memory projections of the stored graph.

| Algorithm | Applied to | Result | Shown in |
|---|---|---|---|
| PageRank | citation graph (papers and `CITES`) | influence of each paper within this field | Overview, paper pages, paper search |
| Weighted PageRank | co-authorship graph | how central each researcher is | Overview |
| Louvain | papers linked by `CITES` and `SIMILAR_TO` | research clusters, labelled by their most frequent topics | Overview |
| Louvain (weighted) | co-authorship graph | research groups | stored on each author; not shown in the interface |
| `allShortestPaths` (Cypher) | authorship, citation, topic, venue, affiliation and co-author relationships | how any two entities are connected | Graph Explorer |

### 5.5 Related papers

Each paper page shows five lists of related work: papers closest in embedding space, papers that cite the same works (bibliographic coupling), papers frequently cited together with it (co-citation), its references, and the papers that cite it. All except the first come purely from graph structure. An optional button asks Gemini to summarise how these papers relate to each other and to suggest possible next directions; the result is labelled as AI-generated.

## 6. User interface

The frontend is a React application written in TypeScript, built with Vite and styled with Tailwind CSS. Graphs are drawn with Cytoscape.js and charts with Recharts. The visual style is deliberately quiet: an ivory background, charcoal text, serif headings (Source Serif 4), a sans-serif interface font (IBM Plex Sans) and a single forest-green accent.

| Page | Contents |
|---|---|
| Overview | Key figures, publications per year, emerging topics, the most influential papers, the most central researchers, research clusters, and recent highly cited papers |
| Graph Explorer | Search for any entity and view its neighbourhood; click to inspect a node, double-click to expand it, hide node categories, zoom; trace the shortest connection between two entities |
| Research Assistant | Graph questions and literature questions, suggested questions, the conversation history, and for each answer the Cypher query, the result rows and a graph |
| Papers | Semantic or keyword search with year, topic and sort options; each paper has its own page with metrics, abstract and related papers |
| Method & Evaluation | The motivation for the project, why a graph database was chosen, and the measured results |

If no language model is configured, the Research Assistant explains that it is unavailable and the rest of the application works normally.

## 7. Backend API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | database connectivity and whether the language model is configured |
| GET | `/api/stats/overview` | counts, publications per year, top topics and countries |
| GET | `/api/analytics/influential-papers` | papers ranked by PageRank |
| GET | `/api/analytics/top-authors` | researchers ranked by co-authorship PageRank |
| GET | `/api/analytics/communities` | research clusters with their main topics and key papers |
| GET | `/api/analytics/emerging-topics` | topics whose share of papers has grown since 2022 |
| GET | `/api/analytics/recent-papers` | recent papers ranked by citations |
| GET | `/api/search?q=&types=` | full-text search over all entity types |
| GET | `/api/graph/neighborhood?eid=` | the neighbourhood of a node for the explorer |
| GET | `/api/graph/node?eid=` | details of a single node |
| GET | `/api/graph/path?source=&target=` | shortest paths between two nodes |
| GET | `/api/papers/search` | semantic or keyword paper search with filters and sorting |
| GET | `/api/papers/topics` | topics available as filters |
| GET | `/api/papers/{id}` | a single paper |
| GET | `/api/papers/{id}/related` | the five kinds of related papers |
| POST | `/api/ai/query` | natural-language graph question |
| POST | `/api/ai/research` | literature question answered from retrieved papers |
| POST | `/api/ai/explain-paper/{id}` | AI summary of a paper's related work |
| POST | `/api/cypher/run` | run a user-written query through the same read-only validator |
| GET | `/api/evaluation` | the latest measured evaluation results |

Invalid input returns 422. A query written in the Cypher console that is rejected or fails returns 400 with the reason. A natural-language question for which no usable query could be produced after two attempts returns 200 with `ok: false`, the reason and the attempted queries, so the page can show them. An unavailable database, a rejected database login or an unconfigured language model returns 503. An exhausted Gemini quota returns 429 with an explanation, and an unexpected failure in one of the application's own queries returns 500 and is logged.

## 8. Code structure

```
ScholarGraph/
├── docker-compose.yml        Neo4j, backend and frontend
├── .env.example              configuration template
├── docs/                     design, evaluation and testing documents, screenshots
├── backend/
│   ├── app/
│   │   ├── main.py           application setup and error handling
│   │   ├── config.py, db.py  settings and Neo4j access
│   │   ├── routers.py        REST endpoints
│   │   ├── services/         statistics, graph exploration, papers
│   │   └── ai/               validator, natural-language queries, GraphRAG, Gemini client, embeddings, prompts
│   ├── ingest/               fetch_openalex.py, build_graph.py
│   ├── evaluation/           test questions, graph vs SQL comparison, run_all.py
│   ├── tests/                pytest suite
│   └── data/                 OpenAlex snapshot and evaluation results
└── frontend/
    ├── src/api/              typed API client
    ├── src/components/       graph view, search box, shared components
    ├── src/pages/            one file per page
    └── e2e/                  Playwright browser tests
```

## 9. Evaluation plan

| Measure | Method |
|---|---|
| Valid query rate | share of generated queries that pass the validator and run without error |
| Query benchmark | 22 test questions, each with a hand-written reference query; a generated query passes if its results contain at least 80% of the reference answers. Extra results are not penalised, and the written answer is not graded |
| Semantic search precision | share of the top ten results that OpenAlex has tagged with the query's topic, over 12 queries, compared with BM25 keyword search |
| Graph vs relational | the same data in normalised SQLite tables; four multi-hop queries compared for identical results, run time and query length |
| Response time | median and 95th-percentile time of the main operations |

Measuring performance on graphs of different sizes was planned but not carried out; it is noted as future work in the evaluation report.

## 10. Risks and how they were handled

| Risk | Effect | Response |
|---|---|---|
| Few citations between the downloaded papers (2.4% at first) | weak PageRank and many isolated papers | citation expansion; `SIMILAR_TO` relationships as a second way of connecting papers |
| Small anonymous OpenAlex budget | rebuilding from the API may fail | data snapshot kept in the repository; optional OpenAlex API key |
| Gemini free-tier limits and model retirements | AI features stop working | configurable model, automatic fallback models, clear messages; everything else works without the language model |
| The language model writes an incorrect query | wrong answer | schema and examples in the prompt, one automatic correction, the query is always shown to the user |
| The language model writes a harmful query | loss of data | the three checks in section 5.1, all covered by tests |
| Instructions hidden in paper abstracts | misleading answers | abstracts passed as quoted data, read-only access, sources always listed |
| Large backend image because of PyTorch | slow Docker builds | CPU-only PyTorch; the embedding model is included in the image |
| No access control in Neo4j Community Edition | read-only access cannot be enforced per user | validator and read-only transactions, documented as a limitation |
| Database and API reachable from the local network | others could query or change the data | Docker publishes every port on the local machine only, and Neo4j limits the memory a single query may use |

## 11. Scope

The following were considered and deliberately left out: uploading personal PDF libraries, user accounts, cloud deployment, and training graph neural networks.
