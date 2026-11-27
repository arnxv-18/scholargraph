# ScholarGraph: Evaluation Results

These results were produced by `python -m evaluation.run_all` (in `backend/`) on 2026-11-27. Running the command again regenerates this file from new measurements.

## 1. The graph

| Node type | Count |
|---|---:|
| Author | 5,555 |
| Keyword | 4,162 |
| Paper | 1,391 |
| Institution | 1,012 |
| Topic | 358 |
| Venue | 325 |

| Relationship | Count |
|---|---:|
| COAUTHOR | 18,720 |
| CITES | 16,489 |
| HAS_KEYWORD | 7,837 |
| WROTE | 7,020 |
| AFFILIATED_WITH | 6,035 |
| SIMILAR_TO | 4,577 |
| ABOUT | 4,173 |
| PUBLISHED_IN | 1,378 |

Citation expansion added the works cited by at least three of the seed papers:

| | Papers | Citation links within the data set |
|---|---:|---:|
| Before expansion | 1,092 | 4,294 |
| After expansion | 1,391 | 16,489 |

17 papers have no author information in OpenAlex, and 129 papers are not linked by citation to any other paper in the data set.

## 2. Semantic search

12 plain-language queries were run through semantic search and through BM25 keyword search. A result counts as relevant if OpenAlex has tagged the paper with a matching topic or keyword. These tags are assigned by OpenAlex, independently of the embeddings used for the search.

| Method | Relevant results in the top 10 |
|---|---:|
| Semantic search (all-MiniLM-L6-v2 embeddings and a vector index) | 91.7% |
| Keyword search (BM25 over titles and abstracts) | 75.8% |

<details><summary>Results for each query</summary>

| Query | Semantic | Keyword |
|---|---:|---:|
| neural networks that learn from graph-structured data | 100% | 90% |
| suggesting items to users based on their past interactions | 100% | 100% |
| predicting missing links between nodes in a network | 90% | 70% |
| storing entities and relations as triples for reasoning | 100% | 70% |
| giving language models access to retrieved documents when generating answers | 100% | 70% |
| very large pretrained transformer models for text | 90% | 60% |
| learning low-dimensional vector representations of nodes | 70% | 80% |
| deep convolutional networks for recognising objects in images | 90% | 90% |
| teaching chatbots to follow human instructions with feedback | 100% | 90% |
| querying property graphs with a declarative language | 100% | 70% |
| molecules and proteins modelled as graphs | 60% | 40% |
| social network analysis and community detection | 100% | 80% |

</details>

## 3. Generating Cypher from plain-English questions

The test set has 22 questions, each with a reference Cypher query written by hand (`backend/evaluation/benchmark.py`). A generated query passes when its results contain at least 80% of the reference answers. This measures the query results only: extra results are not penalised, and the written answer is not graded. Models used: gemini-3.5-flash-lite, gemini-3.6-flash.

| Measure | Result |
|---|---:|
| Queries that passed the read-only check and ran without error | 100.0% |
| Questions whose query returned at least 80% of the reference answers | 19 of 22 (86.4%) |

<details><summary>Results for each question</summary>

| Question | Valid | Reference answers found | Passed |
|---|:-:|---:|:-:|
| Who wrote the paper 'Graph Attention Networks'? | yes | 100% | yes |
| In which year was 'Attention Is All You Need' published? | yes | 100% | yes |
| How many papers are in the graph? | yes | 100% | yes |
| Which 5 papers have the highest PageRank? | yes | 100% | yes |
| Which 5 papers have the most global citations? | yes | 100% | yes |
| Which author wrote the most papers in the graph? Give the top 3. | yes | 100% | yes |
| List the co-authors of Yoshua Bengio. | yes | 49% | no |
| Which institution is Jure Leskovec affiliated with? | yes | 100% | yes |
| Which papers in the graph cite 'Semi-Supervised Classification with Graph Convolutional Networks'? | yes | 12% | no |
| Which papers does 'Graph Attention Networks' cite? | yes | 46% | no |
| In which venue was 'Deep Residual Learning for Image Recognition' published? | yes | 100% | yes |
| How many papers were published in 2021? | yes | 100% | yes |
| Which 5 countries have the most papers, by author institution? | yes | 100% | yes |
| Which 5 institutions have the most papers? | yes | 100% | yes |
| What topics is the paper 'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding' about? | yes | 100% | yes |
| Which authors have co-authored with Thomas Kipf? | yes | 100% | yes |
| Which 5 authors have the highest collaboration PageRank? | yes | 100% | yes |
| How many papers did Kaiming He write in this graph? | yes | 100% | yes |
| Which 5 papers about recommender systems have the most citations? | yes | 100% | yes |
| Which papers are most similar to 'Graph Attention Networks' according to SIMILAR_TO edges? | yes | 100% | yes |
| Who are the authors of the most cited paper published after 2020? | yes | 100% | yes |
| Which venues published the most papers? Give the top 3. | yes | 100% | yes |

</details>

The queries above were generated by Gemini on 2026-11-27. After a later fix to the similarity links, the saved queries were replayed against the corrected graph without calling Gemini again; the pass or fail result of every question was unchanged.

The questions that did not pass, with the generated query and the reason:

**List the co-authors of Yoshua Bengio.** (49% of 51 reference answers found). The query is correct in form, but it returned at most 25 rows while the full answer has 51, so the list was cut off.

```cypher
MATCH (a:Author)-[r:COAUTHOR]-(b:Author) WHERE toLower(a.name) CONTAINS 'yoshua bengio' RETURN b.name AS coauthor, r.weight AS shared_papers ORDER BY shared_papers DESC LIMIT 25
```

**Which papers in the graph cite 'Semi-Supervised Classification with Graph Convolutional Networks'?** (12% of 212 reference answers found). The query is correct in form, but it returned at most 25 rows while the full answer has 212, so the list was cut off.

```cypher
MATCH (p:Paper)-[:CITES]->(t:Paper) WHERE toLower(t.title) CONTAINS 'semi-supervised classification with graph convolutional networks' RETURN p.title AS paper, p.year AS year, p.citedBy AS citations ORDER BY citations DESC LIMIT 25
```

**Which papers does 'Graph Attention Networks' cite?** (46% of 26 reference answers found). The title was matched with CONTAINS, which also picked up papers with similar titles. Their results filled the 25-row limit before all the reference answers were returned.

```cypher
MATCH (p:Paper)-[:CITES]->(cited:Paper) WHERE toLower(p.title) CONTAINS 'graph attention networks' RETURN cited.title AS paper, cited.year AS year, cited.citedBy AS citations ORDER BY citations DESC LIMIT 25
```

## 4. Read-only safety

The validator rejected 25 of 25 unsafe or malformed test queries (writes, deletes, APOC, GDS and DBMS procedures, multiple statements, `LOAD CSV` and others) and accepted 13 of 13 safe ones. As a second safeguard, queries run in a read-only transaction; `tests/test_graph_integrity.py` confirms that Neo4j refuses a write inside one. Each query is also limited to 15 seconds and 200 rows.

## 5. Graph database compared with a relational database

The same papers, authors, authorship and citation data were loaded into normalised SQLite tables, and four multi-hop questions were written in both Cypher and SQL. Both databases returned identical results for every query. Times are medians over 8 well-connected starting points, each run 15 times. The Neo4j client time includes the network round trip to the database server; the Neo4j engine time is the server's own measurement, reported in whole milliseconds. SQLite runs inside the same process.

| Query | Same results | Average result size | Neo4j client (ms) | Neo4j engine (ms) | SQLite (ms) | Cypher lines | SQL lines | SQL joins |
|---|:-:|---:|---:|---:|---:|---:|---:|---:|
| Co-authors (1 hop) | yes | 44.2 | 1.94 | 0.0 | 0.03 | 3 | 4 | 1 |
| Co-authors of co-authors (2 hops) | yes | 185.2 | 5.21 | 1.0 | 0.31 | 4 | 7 | 3 |
| Papers reachable within 3 citation hops | yes | 368.1 | 6.33 | 1.0 | 2.67 | 2 | 8 | 1 |
| Co-cited papers (2 hops, aggregated) | yes | 207.8 | 4.83 | 1.0 | 0.37 | 3 | 4 | 1 |

At this size (1,391 papers) both databases answer in a few milliseconds, and SQLite is faster because it avoids the network. The more important difference is in how the queries are written and how their cost grows. In SQL, each additional hop is another join of the authorship or citation table with itself, or a recursive query. In Cypher it is one more step in the pattern, which Neo4j answers by following stored links from the records already found. Whether, and at what size, this makes Neo4j faster was not measured here; it would need a much larger graph and is left as future work.

## 6. Response times

Times for the main operations, measured in the backend's service layer on a laptop (20 runs each).

| Operation | Median (ms) | 95th percentile (ms) |
|---|---:|---:|
| Full-text entity search | 3.2 | 5.7 |
| Neighbourhood (1 hop, up to 60 nodes) | 17.1 | 20.7 |
| Shortest paths between two entities | 1.9 | 2.2 |
| Semantic search (embed + vector index) | 12.7 | 15.8 |
| Related papers (5 graph queries) | 15.6 | 23.8 |
| Dashboard overview | 34.8 | 44.4 |
| Louvain clusters summary | 6.0 | 8.4 |

Performance on graphs of different sizes was not measured.
