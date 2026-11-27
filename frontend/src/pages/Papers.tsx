import { Search } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api/client'
import { Empty, ErrorBox, PageHeader, PaperResult, Segmented, Spinner } from '../components/common'
import { useAsync, useDebounced, usePageTitle } from '../lib/ui'

type Sort = 'relevance' | 'citations' | 'year'

const LIMIT = 30
const SORT_TEXT: Record<Sort, string> = { relevance: '', citations: ', most cited first', year: ', newest first' }

function countLabel(n: number, q: string, sort: Sort) {
  const papers = n === 1 ? 'paper' : 'papers'
  if (q) return `${n === LIMIT ? `Top ${n}` : n} ${papers} for “${q}”${SORT_TEXT[sort]}`
  const order = sort === 'relevance' ? ', most influential first' : SORT_TEXT[sort]
  return `${n === LIMIT ? `Top ${n}` : n} ${papers}${order}`
}

export default function Papers() {
  usePageTitle('Papers')
  const [q, setQ] = useState('')
  const [mode, setMode] = useState<'semantic' | 'keyword'>('semantic')
  const [yearFrom, setYearFrom] = useState('')
  const [yearTo, setYearTo] = useState('')
  const [topic, setTopic] = useState('')
  const [sort, setSort] = useState<Sort>('relevance')
  const dq = useDebounced(q.trim(), 400)
  const yf = useDebounced(yearFrom, 400)
  const yt = useDebounced(yearTo, 400)
  const topics = useAsync(() => api.topics(), [])
  const results = useAsync(
    () =>
      api.searchPapers({
        q: dq,
        mode,
        yearFrom: yf.length === 4 ? Number(yf) : undefined,
        yearTo: yt.length === 4 ? Number(yt) : undefined,
        topic: topic || undefined,
        sort,
        limit: LIMIT,
      }),
    [dq, mode, yf, yt, topic, sort],
  )

  const sorted = results.data ?? []

  const filtersActive = yearFrom || yearTo || topic
  const yearInvalid = (yf.length === 4 && yt.length === 4 && Number(yf) > Number(yt))

  return (
    <div>
      <PageHeader title="Papers">
        Semantic search finds papers by meaning: your query is embedded and matched through Neo4j’s vector index. Keyword
        search ranks title and abstract matches with BM25. Both can be narrowed through the graph by year and topic.
      </PageHeader>

      <div className="mb-8 flex flex-wrap gap-3">
        <div className="relative min-w-[280px] flex-1">
          <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-faint" />
          <input
            className="field py-2.5 pl-9 text-[15px]"
            aria-label="Search papers"
            placeholder={mode === 'semantic' ? 'Describe what you are looking for, e.g. “using graphs to recommend products”' : 'Words in titles and abstracts…'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <Segmented label="Search mode" value={mode} onChange={setMode} options={[{ key: 'semantic', label: 'Semantic' }, { key: 'keyword', label: 'Keyword' }]} />
      </div>

      <div className="grid gap-10 lg:grid-cols-[230px_1fr]">
        <aside aria-label="Filters" className="space-y-6">
          <div>
            <div className="caption mb-2">Publication year</div>
            <div className="flex items-center gap-2">
              <input className="field num" inputMode="numeric" maxLength={4} aria-label="From year" placeholder="From" value={yearFrom} onChange={(e) => setYearFrom(e.target.value.replace(/\D/g, ''))} />
              <span className="text-faint">–</span>
              <input className="field num" inputMode="numeric" maxLength={4} aria-label="To year" placeholder="To" value={yearTo} onChange={(e) => setYearTo(e.target.value.replace(/\D/g, ''))} />
            </div>
            {yearInvalid && <p className="mt-1.5 text-xs text-danger">“From” is after “To”.</p>}
          </div>
          <div>
            <div className="caption mb-2">Topic</div>
            <select className="field" aria-label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">All topics</option>
              {topics.data?.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <div className="caption mb-2">Sort by</div>
            <select className="field" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="relevance">{dq ? 'Relevance' : 'Influence (PageRank)'}</option>
              <option value="citations">Citations</option>
              <option value="year">Newest first</option>
            </select>
          </div>
          {filtersActive && (
            <button className="btn-quiet -ml-2 text-xs" onClick={() => { setYearFrom(''); setYearTo(''); setTopic('') }}>
              Clear filters
            </button>
          )}
        </aside>

        <section aria-label="Results" className="min-w-0">
          <div className="mb-1 flex items-baseline justify-between border-b border-line pb-3 text-sm text-muted">
            <span>
              {results.loading
                ? 'Searching…'
                : countLabel(sorted.length, dq, sort)}
            </span>
            {dq && mode === 'semantic' && <span className="text-xs">Relevance is the similarity between your query and the paper (0 to 1)</span>}
          </div>
          {results.loading ? (
            <Spinner label={mode === 'semantic' ? 'Searching by meaning…' : 'Searching…'} />
          ) : results.error ? (
            <div className="pt-3"><ErrorBox message={results.error} /></div>
          ) : sorted.length ? (
            sorted.map((p, i) => <PaperResult key={p.id} paper={p} rank={i + 1} scoreLabel={dq ? (mode === 'semantic' ? 'Relevance' : 'BM25') : undefined} />)
          ) : (
            <Empty>No papers match these filters. Try widening the year range or clearing the topic.</Empty>
          )}
        </section>
      </div>
    </div>
  )
}
