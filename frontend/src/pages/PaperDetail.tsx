import { ArrowLeft, ExternalLink, Network, Sparkles } from 'lucide-react'
import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, type Related } from '../api/client'
import { useHealth } from '../lib/state'
import { Empty, ErrorBox, Figure, PaperResult, Spinner, Tabs } from '../components/common'
import { fmt, useAsync, usePageTitle } from '../lib/ui'
import NotFound from './NotFound'

type RelKey = keyof Related
const REL_TABS: { key: RelKey; label: string; help: string; score?: string }[] = [
  { key: 'similar', label: 'Semantically similar', help: 'Papers whose title and abstract are closest in meaning to this one.', score: 'Similarity' },
  { key: 'coupled', label: 'Shared references', help: 'Bibliographic coupling: papers that cite the same works as this one.', score: 'Shared refs' },
  { key: 'cocited', label: 'Co-cited', help: 'Papers that are frequently cited together with this one.', score: 'Co-citations' },
  { key: 'cites', label: 'References', help: 'Papers in the graph that this paper cites.' },
  { key: 'citedBy', label: 'Cited by', help: 'Papers in the graph that cite this paper.' },
]

export default function PaperDetail() {
  const { id = '' } = useParams()
  const health = useHealth()
  const aiOff = health !== null && !health.ai_enabled
  const p = usePaper(id)
  usePageTitle(p.data?.title ?? 'Paper')
  const related = useAsync(() => api.related(id), [id])
  const [tab, setTab] = useState<RelKey>('similar')
  const [explain, setExplain] = useState<{ for?: string; loading: boolean; text?: string; error?: string }>({ loading: false })

  if (p.loading) return <Spinner />
  if (p.notFound) return <NotFound />
  if (p.error || !p.data) return <ErrorBox message={p.error ?? 'Not found'} />
  const d = p.data
  const current = REL_TABS.find((t) => t.key === tab)!
  const explanation = explain.for === id ? explain : { loading: false }

  const runExplain = async () => {
    setExplain({ for: id, loading: true })
    try {
      const r = await api.explainPaper(id)
      setExplain({ for: id, loading: false, text: r.explanation })
    } catch (e) {
      setExplain({ for: id, loading: false, error: (e as Error).message })
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-10">
      <Link to="/papers" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Papers
      </Link>

      <header className="border-b border-line pb-8">
        <p className="text-sm text-muted">
          Published {d.year}{d.venue && <> in <span className="italic">{d.venue}</span></>}
          {d.expanded && <span className="ml-2 tag" title="Not one of the seed papers: added because at least three papers in the graph cite it">Foundational reference</span>}
        </p>
        <h1 className="mt-3 font-serif text-[36px] leading-[1.15] font-medium tracking-tight text-ink">{d.title}</h1>
        <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
          {d.authors.map((a, i) => (
            <span key={a.id}>
              <Link to={`/explore?q=${encodeURIComponent(a.name)}&type=Author`} className="link">{a.name}</Link>
              {a.institution && <span className="text-muted"> ({a.institution})</span>}
              {i < d.authors.length - 1 && ', '}
            </span>
          ))}
          {d.authors.length === 0 && <span className="text-muted">Authorship data not available in OpenAlex.</span>}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link to={`/explore?eid=${encodeURIComponent(d.eid)}`} className="btn-primary"><Network className="h-4 w-4" /> View in graph</Link>
          {d.doi && <a href={d.doi} target="_blank" rel="noreferrer" className="btn-secondary"><ExternalLink className="h-3.5 w-3.5" /> DOI</a>}
          <a href={d.url} target="_blank" rel="noreferrer" className="btn-secondary"><ExternalLink className="h-3.5 w-3.5" /> OpenAlex</a>
        </div>
      </header>

      <section aria-label="Metrics" className="panel grid grid-cols-2 divide-line md:grid-cols-4 md:divide-x">
        <Figure value={fmt(d.citedBy)} label="Citations" note="worldwide (OpenAlex)" />
        <Figure value={fmt(d.citedByCount)} label="Cited in this graph" />
        <Figure value={fmt(d.citesCount)} label="References in this graph" />
        <Figure value={d.pagerank?.toFixed(2) ?? '—'} label="PageRank" note="influence in the citation graph" />
      </section>

      <section className="grid gap-10 lg:grid-cols-[1fr_260px]">
        <div>
          <h2 className="caption mb-3">Abstract</h2>
          <p className="font-serif text-[17px] leading-[1.7] text-ink-2">{d.abstract || 'No abstract available.'}</p>
        </div>
        <div className="space-y-6">
          <div>
            <h2 className="caption mb-2">Topics</h2>
            <ul className="space-y-1 text-sm text-ink">{d.topics.map((t) => <li key={t.name}>{t.name}</li>)}</ul>
          </div>
          <div>
            <h2 className="caption mb-2">Keywords</h2>
            <div className="flex flex-wrap gap-1.5">{d.keywords.map((k) => <span key={k} className="tag">{k}</span>)}</div>
          </div>
        </div>
      </section>

      <section className="panel p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-serif text-xl text-ink">Research context</h2>
            <p className="mt-0.5 text-[13px] text-muted">AI-generated from the related papers below: how they connect, and possible next directions.</p>
          </div>
          <button className="btn-secondary" onClick={runExplain} disabled={explanation.loading || aiOff}>
            <Sparkles className="h-3.5 w-3.5" /> {aiOff ? 'AI not available' : explanation.text ? 'Regenerate' : 'Explain with AI'}
          </button>
        </div>
        {explanation.loading && <Spinner label="Reading the related work…" />}
        {explanation.error && <div className="mt-4"><ErrorBox message={explanation.error} /></div>}
        {explanation.text && <div className="prose-answer mt-4 border-t border-line pt-4"><ReactMarkdown>{explanation.text}</ReactMarkdown></div>}
      </section>

      <section>
        <h2 className="mb-1 font-serif text-xl text-ink">Related papers</h2>
        <p className="mb-4 text-[13px] text-muted">Papers connected to this one in five different ways.</p>
        <Tabs value={tab} onChange={setTab} tabs={REL_TABS.map((t) => ({ key: t.key, label: t.label, count: related.data?.[t.key].length }))} />
        <p className="mt-3 text-[13px] text-muted">{current.help}</p>
        {related.loading ? <Spinner /> : related.error ? <ErrorBox message={related.error} /> : related.data?.[tab].length ? (
          related.data[tab].map((r) => <PaperResult key={r.id} paper={r} scoreLabel={current.score} />)
        ) : <Empty>No papers in the graph for this relation.</Empty>}
      </section>
    </div>
  )
}

function usePaper(id: string) {
  const state = useAsync(() => api.paper(id).catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e }), [id])
  return { ...state, notFound: !state.loading && !state.error && state.data === null }
}
