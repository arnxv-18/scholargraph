# ScholarGraph: Testing Report

This report describes how ScholarGraph was tested, the results, the problems found along the way and how they were fixed, and the limitations that remain. The figures come from the test suites and scripts listed in section 1. In addition to the automated tests, the whole code base was read through in independent reviews of the backend and of the frontend, and a second, separate review checked the final version; the problems they found are included in section 4.

The tests were run on macOS with Python 3.13, Node 23, Neo4j 5.26 Community Edition in Docker (with Graph Data Science 2.13 and APOC), Google Chrome driven by Playwright 1.65, and the free tier of the Gemini API.

## 1. Summary

| Test suite | How to run it | Tests | Result |
|---|---|---:|---|
| Backend unit and integration tests | `cd backend && python -m pytest` | 98 | all passed |
| Backend lint | `cd backend && ruff check .` | | no findings |
| Frontend type check and lint | `cd frontend && npx tsc -b && npm run lint` | | no errors |
| Browser tests against the development server | `cd frontend && npm run test:e2e` | 45 | all passed |
| Browser tests against the Docker build | `E2E_BASE_URL=http://localhost:3000 npm run test:e2e` | 45 | all passed |
| Browser tests using real Gemini answers | `E2E_REAL_AI=1 npx playwright test -g "real Gemini"` | 2 | both passed |
| Evaluation scripts | `cd backend && python -m evaluation.run_all` | | see [EVALUATION.md](EVALUATION.md) |
| Docker installation | `docker compose up -d --build`, then building the graph inside the container | manual | all pages and API endpoints worked, including a real AI answer |

## 2. Backend tests

The backend tests use pytest. Tests that need the database are skipped automatically when Neo4j is not running.

| File | What it covers |
|---|---|
| `test_cypher_guard.py` | The read-only validator, with 13 queries that must be accepted and 25 that must be rejected (the cases are kept in `evaluation/guard_cases.py`). The rejected set includes writes and deletes, `INSERT`, lower-case keywords, a second statement after a semicolon, writes hidden behind comments and quotes, APOC, GDS and DBMS functions and procedures (also in backticks), procedures that are not on the allow-list, `LOAD CSV`, `FOREACH`, `CALL ... IN TRANSACTIONS`, a `LIMIT` that is not a number, and queries without `RETURN`. It also checks that row limits are added or reduced, including after a trailing comment, that `UNION` queries are left to the driver's row cap, and that words such as "SET" inside a string, an escaped quote or a quoted name are not mistaken for commands. |
| `test_ingest.py` | Rebuilding abstracts from OpenAlex's inverted-index format, shortening OpenAlex IDs, normalising records, the cap on authors per paper, and the citation statistics. |
| `test_graph_integrity.py` | Checks on the live graph: all constraints exist; the vector and full-text indexes are online; citations only connect papers and no paper cites itself; relationships point in the right direction; every paper has an embedding, a PageRank score and a community; co-author weights equal the true number of shared papers; and Neo4j refuses a write inside a read transaction. |
| `test_api.py` | Every REST endpoint through FastAPI's test client, including a full flow from entity search to neighbourhood to shortest path, semantic and keyword search with a year filter, paper details and related papers, 404 for an unknown paper, the read-only Cypher console, and 422 responses for invalid input. |
| `test_text2cypher.py` | The natural-language query pipeline with a stand-in for the language model. It covers a normal answer; a rejected query followed by a corrected one; a database error passed back for correction; and two failures in a row, after which the pipeline stops and the database is unchanged. |
| `test_reliability.py` | How the system behaves when things go wrong. Gemini server errors are retried; a timeout or an exhausted daily quota moves on to the next model; a clear error is returned when every model has failed; malformed model output is handled; a missing API key gives 503; a database outage gives 503; a rate limit reaches the user as 429. It also checks that the driver returns at most 200 rows even for a `UNION` query, that a keyword search containing "OR" works, that semantic search with a narrow year filter still finds every matching paper and agrees with the unfiltered index on the top results, that sorting without a query covers the whole graph, that author counts are returned, that a rejected database login is reported as a server problem (503), that re-running ingestion creates no duplicate nodes or relationships, that the data snapshot contains no duplicate papers, that embeddings are normalised and rank related text above unrelated text, that PageRank favours papers cited within the graph, and that Louvain finds several sizeable communities. |

## 3. Browser tests

The browser tests use Playwright with the installed Google Chrome. Any error written to the browser console fails the test, except in tests that deliberately simulate a failure.

| Area | What is tested |
|---|---|
| Navigation | Every link in the navigation bar opens the right page. No warning banner appears when the system is healthy. Unknown addresses show a "not found" page with a link back. No page shows developer details such as configuration names, shell commands or internal identifiers. No page scrolls sideways. |
| Overview | The key figures match the API. The chart, emerging-topics table, rankings, clusters and recent papers all appear. Paper links open the correct paper, researcher links open the Graph Explorer on that researcher, and both header buttons work. |
| Graph Explorer | The starting graph and its details panel load. Searching loads another entity. Clicking a node shows its details, and double-clicking adds its neighbours. The Expand and Focus buttons work. Legend entries hide and show node types. The zoom and fit buttons work. Turning off similarity edges reloads the graph. "Find a connection" traces a path between two researchers. The paper link in the details panel works. |
| Papers | The default list shows the most influential papers. Semantic search returns relevant papers with scores and abstract excerpts. Keyword search works. The year filter restricts results, an impossible year range is flagged and shows an empty-results message, and the topic filter works. Sorting by citations orders the results correctly. On a paper page, the metrics, abstract, all five related-paper tabs and the "View in graph" link work. An unknown paper shows the "not found" page. |
| Research Assistant | A real graph question returns an answer with its Cypher query and rows and is added to the history. A real literature question returns an answer whose cited papers link to their pages. Error responses from the server are shown. A prepared response displays the answer, the automatic-correction note, the graph, the rows and the query. A question for which no usable query could be written shows the reason and is not labelled as checked. An answer still arrives if the user moves to another page while it is being written. The history survives a page reload and can be cleared. Questions that are too short cannot be sent. The Cypher console runs a safe query and shows why a write was rejected. When no language model is configured, the page explains this. |
| Other buttons and links | DOI and OpenAlex links point to the right addresses and open in a new tab. "Explain with AI" and "Regenerate" work. Author names on a paper page open the explorer. The back link works. The suggested questions work in both assistant modes, and history entries can be clicked. The Cypher console opens and closes. The explorer's mode switch and the search-mode switch both work. |
| Failure handling | If the server cannot be reached, a clear banner and error messages appear instead of a blank page. If the database is down, the banner says so. A server error on a paper page is shown to the user. |

## 4. Problems found and fixed

| | Found during | Problem | Fix |
|---|---|---|---|
| 1 | Data inspection | More than half of the first 608 downloaded papers came from medicine and biology, because OpenAlex's general search also matches full text. | Match the topic in the title or abstract only and require Computer Science as the primary field (98.6% Computer Science afterwards). |
| 2 | Data inspection | Only 2.4% of references pointed to another paper in the data set, so the citation graph was too sparse to analyse. | Added the works cited by at least three seed papers, raising the number of citation links from 4,294 to 16,489. |
| 3 | Building the graph | Louvain community detection failed because citation relationships have no weight property. | Gave citation relationships a default weight in the projection. |
| 4 | API testing | Setting a query time limit caused an error in the database driver, returning HTTP 500. | Used the driver's supported way of setting a transaction timeout. |
| 5 | Browser review | The graph area had zero height because the graph library overrides its container's positioning. | Set the container's position directly on the element. |
| 6 | Browser review | The graph was drawn in a corner until the user interacted with it. | Resize the canvas before laying out the graph, and on every container resize. |
| 7 | Frontend build | The styling framework could not reuse the project's own component classes. | Declared them in the form the framework expects. |
| 8 | Backend tests | Tests that ran after the API tests failed because the database connection had been closed. | Reset the shared connection when the application shuts down. |
| 9 | Evaluation | The keyword-search baseline scored 0% because it required every word of a sentence to appear in a title, which made the comparison unfair. | Used BM25 ranking over a combined title and abstract index. |
| 10 | Evaluation | One graph-versus-SQL query gave different results in the two databases. Cypher never reuses a relationship within one pattern, while the SQL version did. | Rewrote both queries so they mean exactly the same thing; the script now checks that every result set is identical. |
| 11 | Real API use | The originally chosen Gemini models were not available to new API keys. | Made the model configurable, added a command that lists available models, and updated the default. |
| 12 | Real API use | Gemini sometimes returned "high demand" errors. | Retry with increasing delays, then show a clear message. |
| 13 | Real API use | The free-tier quota for the main model (20 requests a day at the time) ran out, and the evaluation stopped. | Automatic fallback to a list of other models. The model that answered is shown to the user and recorded in the evaluation. |
| 14 | Real API use | One request to Gemini never returned, leaving the page waiting indefinitely. | A 45-second limit on each request, then the next model, then a clear error. |
| 15 | Browser review | The warning banner blamed the database even when it was the server that was down. | Separate messages for the two cases. |
| 16 | Interface review | Some developer details were visible to readers, such as configuration names, shell commands, an API documentation link and raw database field names. | Rewrote the text for readers and moved developer instructions to the README. A browser test now checks every page. |
| 17 | Interface review | The node details panel showed the year 2017 as "2,017". | Years are no longer formatted as numbers; a test covers this. |
| 18 | Interface review | A stray scrollbar appeared in the navigation bar. | Hidden. |
| 19 | Code review | An unused database helper function. | Removed. |
| 20 | Code review | Four ways to get a write past the validator: a quote inside a comment, a comment marker inside a string, a quote inside a backtick-quoted name, and the newer `INSERT` keyword. In all four cases Neo4j's read-only transaction still refused the write, so no data was at risk. | Rewrote the validator to read the query in a single left-to-right pass and added `INSERT`; all four are now test cases. |
| 21 | Code review | `apoc` written in backticks got past the namespace check, so an APOC text function could run. | The namespace check now reads quoted names. |
| 22 | Code review | The 200-row cap could be avoided with a trailing comment after `LIMIT`, or with `UNION`. | The cap is now enforced by the database driver for every query. |
| 23 | Code review | About a quarter of the "similar paper" links were missing, because only one direction of each pair was considered when building them. | Fixed and the graph rebuilt (4,577 links instead of 3,084). The saved AI benchmark queries were re-run against the new graph and their results did not change. |
| 24 | Code review | A keyword search containing the word "OR" caused a search error. | Words are lower-cased so that they are searched for rather than read as operators. |
| 25 | Code review | A wrong database password was reported to the user as "query failed", and the model shown under an answer could belong to another user's request. | Separate error for database login problems; the model name is tracked per request. |
| 26 | Code review | In the Graph Explorer, a slow earlier request could overwrite the result of a later one, and editing a search box after choosing a result kept the old choice. | Only the latest request may update the page, and editing a box clears the earlier choice. |
| 27 | Code review | Leaving the Research Assistant while an answer was being written lost the answer. | The conversation is now kept above the individual pages. |
| 28 | Code review | Paper search sorted only the 30 results it had already loaded, and "et al." was shown for papers with exactly four authors. | Sorting is done by the database; the number of authors is returned with each paper. |
| 29 | Code review | New pages opened scrolled down, every page had the same browser title, and the search suggestions, tabs and toggles could not be fully used with a keyboard or screen reader. | Scroll reset on navigation, a title per page, and keyboard and screen-reader support for these controls. |
| 30 | Code review | Several browser tests would still pass if the feature they test were broken. | Strengthened, and two new tests added. |
| 31 | Docker test | After the test tools were separated from the runtime requirements, the backend container failed to start because one of them is also used by the AI client. | Moved back to the runtime requirements. |
| 32 | Browser test | The new scroll reset crashed every page in current Chrome, where `window.scrollTo` returns a value that React does not accept from an effect. | Written so that nothing is returned. |
| 33 | Second review | Semantic search applied year and topic filters after taking the overall top results, so a narrow filter could return nothing: "graph neural networks" limited to 2000 returned 0 papers although 4 match. | With a filter, matching papers are selected first and then ranked by exact similarity; covered by a regression test. |
| 34 | Second review | Some documentation overstated results: the query benchmark was described as answers being correct, and free-tier capacity and graph-database performance were described in absolute terms. | Reworded to describe exactly what was measured. |

Two further failures turned out to be mistakes in the tests rather than in the application: a citation count displayed as "57K" was read incorrectly, and a rule meant to block API calls also blocked one of the application's own files. Both were corrected in the tests.

## 5. Known limitations

- **Labels in busy graphs.** Every node in the Graph Explorer is labelled, so labels can overlap around a node with many neighbours. Hovering over a node, zooming in or hiding a category in the legend makes them readable. A version that labelled only the most important nodes had no overlaps, but it was not kept because it showed fewer names at once.
- **Gemini free tier.** Quotas are small and vary by model and over time, and each graph question needs at least two model calls. The fallback models extend this, but heavy use within one day can still reach the limit, in which case the application says so.
- **Small screens.** The pages adapt to narrower windows, but phone-sized layouts were not tested systematically.
- **Scale.** Performance was measured only on this graph of about 1,400 papers. Testing on larger graphs is future work.
- **Language model accuracy.** The benchmark has 22 questions and checks only whether the query returns the expected answers; it does not penalise extra results or grade the written answer, and real questions can be more ambiguous. The model is instructed to answer only from the returned rows, but this cannot be guaranteed, so every generated query and its rows are shown so that the answer can be checked.
- **Data.** Topic labels come from OpenAlex's own classifier and are sometimes unexpected, and 17 papers have no author information in OpenAlex.
- **Access control.** Neo4j Community Edition has no user roles, so read-only safety relies on the validator and read-only transactions, both of which are tested.
- **Shared database for tests.** The integration tests run against the same database as the application. They only read, except one test that re-loads 25 existing papers to check that this creates no duplicates.
