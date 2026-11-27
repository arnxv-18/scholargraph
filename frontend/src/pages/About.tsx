import { api, ApiError, type Evaluation } from '../api/client'
import { ErrorBox, PageHeader, SectionTitle, Spinner } from '../components/common'
import { fmt, useAsync, usePageTitle } from '../lib/ui'

const pct = (x: number) => `${(x * 100).toFixed(1)}%`

export default function About() {
  usePageTitle('Method and evaluation')
  // a 404 means the evaluation has not been run yet; anything else is a real error
  const evaluation = useAsync(
    () => api.evaluation().catch((err) => {
      if (err instanceof ApiError && err.status === 404) return null
      throw err
    }),
    [],
  )
  const e: Evaluation | null | undefined = evaluation.data
  const papers = e?.graph?.nodes?.Paper
  const setup = e?.settings

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Method and evaluation">
        Search engines return ranked lists. The most useful knowledge in research is in the relationships between papers,
        people, institutions and ideas. ScholarGraph stores those relationships directly and measures how well each part works.
      </PageHeader>

      <div className="space-y-14">
        <section className="grid gap-10 md:grid-cols-2">
          <div className="space-y-3 text-[15px] leading-relaxed text-ink-2">
            <h2 className="font-serif text-xl text-ink">The problem</h2>
            <p>
              Questions like <em>“who works on both graph neural networks and knowledge graphs?”</em>, <em>“which works is this field
              built on?”</em> or <em>“how are these two researchers connected?”</em> mean following relationships across many papers.
              With keyword search that is slow manual work.
            </p>
            <p>
              ScholarGraph models the field as a property graph in Neo4j. Graph algorithms surface its structure, and an LLM makes it
              queryable in plain language.
            </p>
          </div>
          <div className="space-y-3 text-[15px] leading-relaxed text-ink-2">
            <h2 className="font-serif text-xl text-ink">Why a graph database</h2>
            <ul className="space-y-2">
              <li><strong className="font-medium text-ink">Stored relationships.</strong> Each node links directly to its neighbours, so a query follows those links instead of matching keys across tables. In SQL, every hop is another join.</li>
              <li><strong className="font-medium text-ink">Multi-hop queries are natural.</strong> “Co-authors of co-authors” is one pattern in Cypher and a four-way self-join in SQL.</li>
              <li><strong className="font-medium text-ink">Algorithms run where the data lives.</strong> PageRank and Louvain run on projections of the stored graph.</li>
              <li><strong className="font-medium text-ink">Flexible schema.</strong> Derived edges such as <code className="font-mono text-[13px]">SIMILAR_TO</code> were added without migrations.</li>
            </ul>
          </div>
        </section>

        <section>
          <SectionTitle title="Measured results" note={e?.generated_at ? `Measured on ${e.generated_at.split(' ')[0]} with the scripts in the project’s evaluation folder` : undefined} />
          {evaluation.loading ? (
            <Spinner />
          ) : evaluation.error ? (
            <ErrorBox message={`The evaluation results could not be loaded: ${evaluation.error}`} />
          ) : !e?.semantic_search || !e.guard ? (
            <p className="text-sm text-muted">Evaluation results have not been published for this installation yet.</p>
          ) : (
            <div className="panel grid divide-line md:grid-cols-3 md:divide-x">
              <Metric
                title="Semantic search"
                value={pct(e.semantic_search.precision_at_k)}
                label={`precision@${e.semantic_search.k}`}
                note={`Share of the top ${e.semantic_search.k} results that are on topic, over ${e.semantic_search.queries} test queries. Keyword search scores ${pct(e.semantic_search.keyword_precision_at_k)}.`}
              />
              {e.text_to_cypher ? (
                <Metric
                  title="Graph question benchmark"
                  value={pct(e.text_to_cypher.execution_accuracy)}
                  label="of generated queries returned the expected answers"
                  note={`${e.text_to_cypher.questions} test questions; a query passes when it returns at least 80% of the reference answers (the written answer is not graded). ${pct(e.text_to_cypher.validity_rate)} of the generated queries were valid and ran safely.`}
                />
              ) : (
                <Metric title="Graph question benchmark" value="—" label="not measured yet" note="Measured once a language model is configured." />
              )}
              <Metric
                title="Unsafe queries blocked"
                value={`${e.guard.blocked}/${e.guard.unsafe_total}`}
                label="by the read-only check"
                note={`${e.guard.allowed} of ${e.guard.safe_total} safe test queries were allowed. The database also refuses writes on its own.`}
              />
            </div>
          )}
        </section>

        {e?.graph_vs_relational && (
          <section>
            <SectionTitle
              title="Graph vs relational, same data"
              note={
                (e.graph_vs_relational.every((r) => r.results_identical)
                  ? 'Neo4j and normalised SQLite tables return identical results. '
                  : 'The two databases disagree on at least one query. ') +
                (setup ? `Median times over ${setup.graph_vs_sql_starts} starting points, each run ${setup.graph_vs_sql_runs} times.` : '')
              }
            />
            <div className="panel overflow-auto">
              <table className="w-full text-sm">
                <thead className="caption border-b border-line text-left">
                  <tr>
                    <th className="px-5 py-3 font-semibold">Query</th>
                    <th className="px-3 text-right font-semibold">Same result</th>
                    <th className="px-3 text-right font-semibold">Neo4j engine</th>
                    <th className="px-3 text-right font-semibold">Neo4j + network</th>
                    <th className="px-3 text-right font-semibold">SQLite</th>
                    <th className="px-3 text-right font-semibold">Cypher lines</th>
                    <th className="px-5 text-right font-semibold">SQL lines (joins)</th>
                  </tr>
                </thead>
                <tbody>
                  {e.graph_vs_relational.map((r) => (
                    <tr key={r.name} className="border-b border-line last:border-0">
                      <td className="px-5 py-3 text-ink">{r.name}</td>
                      <td className="px-3 text-right">{r.results_identical ? 'yes' : 'no'}</td>
                      <td className="num px-3 text-right">{r.neo4j_server_ms} ms</td>
                      <td className="num px-3 text-right text-muted">{r.neo4j_ms} ms</td>
                      <td className="num px-3 text-right">{r.sqlite_ms} ms</td>
                      <td className="num px-3 text-right text-ink-2">{r.cypher_lines}</td>
                      <td className="num px-5 text-right text-ink-2">{r.sql_lines} ({r.sql_joins})</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 max-w-3xl text-[13px] leading-relaxed text-muted">
              With {papers ? fmt(papers) : 'this many'} papers both systems answer in milliseconds, and SQLite, which runs inside the same process, is faster than Neo4j over the network.
              The difference shown here is in how each extra hop is written: another join in SQL, or one more step in a Cypher
              pattern. Whether Neo4j becomes faster on much larger graphs was not measured.
            </p>
          </section>
        )}

        <section>
          <SectionTitle title="How generated queries are kept read-only" />
          <ol className="grid gap-px overflow-hidden rounded-md border border-line bg-line md:grid-cols-3">
            {[
              ['Checked before it runs', 'Writes, administrative commands, more than one statement, and procedures that are not on a short allow-list are rejected. Text inside quotes and comments is read correctly, so it can neither hide a command nor trigger a false alarm.'],
              ['Run read-only', 'Every query runs in a read-only transaction, so the database itself refuses any write that got past the first check.'],
              ['Limited and visible', `Each query is stopped after ${setup?.query_timeout_s ?? 15} seconds and returns at most ${setup?.max_query_rows ?? 200} rows. The query is always shown with the answer, and the model is instructed to answer only from the rows it returned.`],
            ].map(([t, d], i) => (
              <li key={t} className="bg-surface p-5">
                <div className="num font-serif text-2xl text-faint">{i + 1}</div>
                <h3 className="mt-1 font-medium text-ink">{t}</h3>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{d}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}

function Metric({ title, value, label, note }: { title: string; value: string; label: string; note: string }) {
  return (
    <div className="p-6">
      <div className="caption">{title}</div>
      <div className="num mt-3 font-serif text-[40px] leading-none text-ink">{value}</div>
      <div className="mt-1.5 text-sm text-ink-2">{label}</div>
      <div className="mt-2 text-xs leading-relaxed text-muted">{note}</div>
    </div>
  )
}
