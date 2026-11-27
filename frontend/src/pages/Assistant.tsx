import { CornerDownLeft, Database, FileText, Play, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { Link } from 'react-router-dom'
import { api, type QueryResult, type ResearchResult } from '../api/client'
import { useConversation, useHealth, type AssistantMode as Mode } from '../lib/state'
import { usePageTitle } from '../lib/ui'
import { ErrorBox, Notice, PageHeader, Segmented, Spinner, Tabs } from '../components/common'
import GraphView from '../components/GraphView'

const SUGGESTIONS: Record<Mode, string[]> = {
  graph: [
    'Who are the most prolific authors on graph neural networks?',
    'Show the co-authors of Yoshua Bengio',
    'Which papers cite “Attention Is All You Need”? Show the 10 most cited.',
    'Which institutions in China publish most on recommender systems?',
    'How is Jure Leskovec connected to Geoffrey Hinton?',
    'Which authors published on both knowledge graphs and language models?',
  ],
  research: [
    'How can knowledge graphs reduce hallucinations in large language models?',
    'What are the main approaches to link prediction?',
    'How do graph neural networks deal with over-smoothing?',
    'What are the trade-offs of retrieval-augmented generation?',
  ],
}

export default function Assistant() {
  usePageTitle('Research Assistant')
  const health = useHealth()
  const { turns, busy, ask: send, clear } = useConversation()
  const [mode, setMode] = useState<Mode>('graph')
  const [input, setInput] = useState('')
  const aiOff = health !== null && !health.ai_enabled
  const refs = useRef<Record<number, HTMLElement | null>>({})

  const scrollTo = (id: number) => setTimeout(() => refs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)

  const ask = (question: string) => {
    if (aiOff) return
    const id = send(mode, question)
    if (id !== null) {
      setInput('')
      scrollTo(id)
    }
  }

  return (
    <div>
      <PageHeader
        title="Research Assistant"
        actions={
          <Segmented
            label="Assistant mode"
            value={mode}
            onChange={setMode}
            options={[
              { key: 'graph', label: 'Graph query', icon: <Database className="h-3.5 w-3.5" /> },
              { key: 'research', label: 'Literature Q&A', icon: <FileText className="h-3.5 w-3.5" /> },
            ]}
          />
        }
      >
        <strong className="font-medium text-ink">Graph query</strong> translates your question into a validated, read-only
        Cypher query and writes the answer from its results. <strong className="font-medium text-ink">Literature Q&amp;A</strong>{' '}
        retrieves papers by meaning, adds their graph context, and writes an answer that cites them.
      </PageHeader>

      {aiOff && (
        <div className="mb-6">
          <Notice>
            The assistant is not available because no language model is configured on the server. You can still query the
            graph directly in the Cypher console at the bottom of this page.
          </Notice>
        </div>
      )}

      <div className="grid gap-10 lg:grid-cols-[260px_1fr]">
        <aside className="space-y-8 lg:sticky lg:top-24 lg:self-start">
          <div>
            <div className="caption mb-3">Suggested questions</div>
            <ul className="space-y-1">
              {SUGGESTIONS[mode].map((q) => (
                <li key={q}>
                  <button
                    disabled={aiOff || busy}
                    onClick={() => ask(q)}
                    className="w-full rounded-md px-2 py-1.5 text-left text-[13px] leading-snug text-ink-2 hover:bg-sunken hover:text-ink disabled:opacity-50"
                  >
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className="mb-3 flex items-center justify-between">
              <span className="caption">This session</span>
              {turns.length > 0 && (
                <button className="btn-quiet py-0.5 text-xs" onClick={clear} disabled={busy} aria-label="Clear conversation">
                  <Trash2 className="h-3 w-3" /> Clear
                </button>
              )}
            </div>
            {turns.length === 0 ? (
              <p className="text-[13px] text-faint">Questions you ask appear here.</p>
            ) : (
              <ol className="space-y-1 border-l border-line">
                {turns.map((t) => (
                  <li key={t.id}>
                    <button onClick={() => scrollTo(t.id)} className="-ml-px block w-full border-l-2 border-transparent py-1 pl-3 text-left text-[13px] leading-snug text-ink-2 hover:border-accent hover:text-ink">
                      <span className="line-clamp-2">{t.question}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>

        <section aria-label="Conversation" className="min-w-0">
          {turns.length === 0 && (
            <div className="panel px-8 py-12 text-center">
              <h2 className="font-serif text-2xl text-ink">Ask the research graph</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-ink-2">
                Pick a suggested question or write your own. Answers come with the evidence behind them: the Cypher query and its rows, or the papers cited.
              </p>
            </div>
          )}
          <div className="space-y-10">
            {turns.map((t) => (
              <article key={t.id} ref={(el) => { refs.current[t.id] = el }} className="scroll-mt-24">
                <div className="mb-3 flex items-baseline gap-3">
                  <span className="caption shrink-0">{t.mode === 'graph' ? 'Graph query' : 'Literature Q&A'}</span>
                  <h3 className="font-serif text-[21px] leading-snug text-ink">{t.question}</h3>
                </div>
                {t.status === 'pending' && <Spinner label={t.mode === 'graph' ? 'Writing a query and searching the graph…' : 'Finding relevant papers and writing an answer…'} />}
                {t.status === 'error' && <ErrorBox message={t.error ?? 'Something went wrong'} />}
                {t.graph && <GraphAnswer r={t.graph} />}
                {t.research && <ResearchAnswer r={t.research} />}
              </article>
            ))}
          </div>

          <form
            className="sticky bottom-0 mt-8 border-t border-line bg-paper pt-4 pb-6"
            onSubmit={(e) => {
              e.preventDefault()
              ask(input)
            }}
          >
            <div className="flex gap-2">
              <input
                className="field py-2.5"
                aria-label="Your question"
                placeholder={mode === 'graph' ? 'Ask about authors, papers, citations, institutions…' : 'Ask a research question…'}
                value={input}
                disabled={aiOff}
                maxLength={500}
                onChange={(e) => setInput(e.target.value)}
              />
              <button className="btn-primary px-5" disabled={busy || aiOff || input.trim().length < 3}>
                Ask <CornerDownLeft className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>

          <CypherConsole />
        </section>
      </div>
    </div>
  )
}

function GraphAnswer({ r }: { r: QueryResult }) {
  const hasGraph = r.graph.nodes.length > 0
  const [tab, setTab] = useState<'graph' | 'rows' | 'cypher'>(hasGraph ? 'graph' : 'rows')
  return (
    <div className="panel">
      <div className="prose-answer px-6 pt-5 pb-2">
        <ReactMarkdown>{r.answer ?? ''}</ReactMarkdown>
      </div>
      {r.ok === false && r.error && (
        <div className="px-6 pb-3">
          <ErrorBox message={`The last query that was tried could not be used: ${r.error}`} />
        </div>
      )}
      {r.ok && r.attempts && r.attempts.length > 0 && (
        <p className="px-6 pb-2 text-xs text-warn">The first query was rejected or failed, and was corrected automatically.</p>
      )}
      <div className="border-t border-line px-6 pt-3 pb-5">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            ...(hasGraph ? [{ key: 'graph' as const, label: 'Graph', count: r.graph.nodes.length }] : []),
            { key: 'rows' as const, label: 'Result rows', count: r.rows.length },
            { key: 'cypher' as const, label: 'Cypher query' },
          ]}
        />
        <div className="mt-4">
          {tab === 'graph' && hasGraph && <GraphView graph={r.graph} height={380} />}
          {tab === 'rows' && <ResultTable columns={r.columns} rows={r.rows} />}
          {tab === 'cypher' && (
            <div>
              {r.reasoning && <p className="mb-2 text-[13px] text-ink-2">{r.reasoning}</p>}
              <pre className="overflow-auto rounded-md border border-line bg-sunken p-4 font-mono text-[12.5px] leading-relaxed text-ink">{r.cypher}</pre>
              {r.ok !== false && (
                <p className="mt-2 text-xs text-muted">
                  Checked as read-only before it ran
                  {r.elapsed_ms !== undefined && <>. Answered in {(r.elapsed_ms / 1000).toFixed(1)} s</>}
                  {r.model && <> by {r.model}</>}.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function ResearchAnswer({ r }: { r: ResearchResult }) {
  // turn [n] markers into links to the cited paper
  const linked = r.answer.replace(/\[(\d+)\]/g, (m, n) => {
    const s = r.sources[Number(n) - 1]
    return s ? `[[${n}]](/papers/${s.id})` : m
  })
  return (
    <div className="panel">
      <div className="prose-answer px-6 pt-5 pb-2 [&_a]:text-accent [&_a]:no-underline">
        <ReactMarkdown components={{ a: ({ href, children }) => <Link to={href ?? '#'}>{children}</Link> }}>{linked}</ReactMarkdown>
      </div>
      <div className="border-t border-line px-6 py-4">
        <div className="caption mb-2">Papers this answer is based on</div>
        <ol className="space-y-2">
          {r.sources.map((s, i) => (
            <li key={s.id} className="flex gap-3 text-sm">
              <span className="num w-6 shrink-0 text-faint">[{i + 1}]</span>
              <div>
                <Link to={`/papers/${s.id}`} className="font-serif text-[15px] text-ink hover:text-accent">{s.title}</Link>
                <div className="text-xs text-muted">
                  {s.authors.slice(0, 3).join(', ')}{s.authors.length > 3 ? ' et al.' : ''}{s.authors.length ? ', ' : ''}{s.year}. Relevance {s.score.toFixed(2)}
                </div>
              </div>
            </li>
          ))}
        </ol>
        {r.model && <p className="mt-3 text-xs text-faint">Written by {r.model} from the papers above.</p>}
      </div>
    </div>
  )
}

function cell(v: unknown): string {
  if (v === null || v === undefined) return '—'
  if (Array.isArray(v)) return v.map(cell).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('name' in o && 'label' in o) return `${o.name} (${o.label})`
    if ('nodes' in o) return `path of ${(o.nodes as unknown[]).length} nodes`
    return JSON.stringify(v)
  }
  return typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(2) : String(v)
}

function ResultTable({ columns, rows }: { columns: string[]; rows: Record<string, unknown>[] }) {
  if (!rows.length) return <p className="py-3 text-sm text-muted">The query returned no rows.</p>
  return (
    <div className="max-h-80 overflow-auto rounded-md border border-line">
      <table className="w-full text-[13px]">
        <thead className="sticky top-0 bg-sunken text-left">
          <tr>{columns.map((c) => <th key={c} className="px-3 py-2 font-mono text-xs font-medium text-ink-2">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line">
              {columns.map((c) => <td key={c} className="num max-w-md truncate px-3 py-1.5 text-ink">{cell(r[c])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CypherConsole() {
  const [open, setOpen] = useState(false)
  const [cypher, setCypher] = useState(
    "MATCH (a:Author)-[:WROTE]->(p:Paper)-[:ABOUT]->(t:Topic)\nWHERE t.name CONTAINS 'Graph Neural'\nRETURN a.name AS author, count(p) AS papers\nORDER BY papers DESC LIMIT 10",
  )
  const [result, setResult] = useState<QueryResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      setResult(await api.runCypher(cypher))
    } catch (e) {
      setError((e as Error).message)
      setResult(null)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel mt-2">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between px-5 py-3.5 text-left">
        <span>
          <span className="font-serif text-[17px] text-ink">Cypher console</span>
          <span className="ml-2 text-xs text-muted">write your own query; it is checked by the same read-only rules</span>
        </span>
        <span className="text-xs text-muted">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-line p-5">
          <textarea
            aria-label="Cypher query"
            className="field h-32 font-mono text-[12.5px] leading-relaxed"
            value={cypher}
            onChange={(e) => setCypher(e.target.value)}
            spellCheck={false}
          />
          <button className="btn-primary" onClick={run} disabled={busy || cypher.trim().length < 5}>
            <Play className="h-3.5 w-3.5" /> Run query
          </button>
          {error && <ErrorBox message={error} />}
          {result && (
            <div className="space-y-3">
              <p className="text-xs text-muted">{result.row_count} rows</p>
              {result.graph.nodes.length > 0 && <GraphView graph={result.graph} height={340} />}
              <ResultTable columns={result.columns} rows={result.rows} />
            </div>
          )}
        </div>
      )}
    </section>
  )
}
