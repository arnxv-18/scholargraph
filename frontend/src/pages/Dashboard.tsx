import { ArrowUpRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../api/client'
import { ErrorBox, Figure, PageHeader, SectionTitle, Spinner } from '../components/common'
import { fmt, useAsync, usePageTitle } from '../lib/ui'

const axis = { stroke: '#989d97', fontSize: 11, tickLine: false }

export default function Dashboard() {
  usePageTitle('')
  const overview = useAsync(() => api.overview(), [])
  const papers = useAsync(() => api.influentialPapers(8), [])
  const authors = useAsync(() => api.topAuthors(8), [])
  const clusters = useAsync(() => api.communities(6), [])
  const emerging = useAsync(() => api.emergingTopics(6), [])
  const recent = useAsync(() => api.recentPapers(6), [])

  if (overview.loading) return <Spinner label="Loading the research graph…" />
  if (overview.error || !overview.data) return <ErrorBox message={overview.error ?? 'No data'} />
  const o = overview.data
  const years = o.papers_per_year.filter((y) => y.year >= 2010)

  return (
    <div className="space-y-12">
      <PageHeader
        title="Graph learning, knowledge graphs and language models"
        actions={
          <div className="flex gap-2">
            <Link to="/explore" className="btn-secondary">Explore the graph</Link>
            <Link to="/assistant" className="btn-primary">Ask a question</Link>
          </div>
        }
      >
        A knowledge graph of the most-cited research in eight connected areas, plus the foundational works they build on.
        Influence is computed with PageRank on citations, and research clusters with Louvain community detection.
      </PageHeader>

      <section aria-label="Key figures" className="panel grid grid-cols-2 divide-line md:grid-cols-3 md:divide-x lg:grid-cols-6">
        <Figure value={fmt(o.nodes.Paper)} label="Papers" />
        <Figure value={fmt(o.nodes.Author)} label="Authors" />
        <Figure value={fmt(o.nodes.Institution)} label="Institutions" />
        <Figure value={fmt(o.relationships.CITES)} label="Citation links" note="between papers in the graph" />
        <Figure value={fmt(o.relationships.COAUTHOR)} label="Collaborations" note="co-author pairs" />
        <Figure value={fmt(o.total_relationships)} label="Relationships" note={`across ${fmt(o.total_nodes)} nodes`} />
      </section>

      <section className="grid gap-10 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <SectionTitle title="Publications over time" note="Papers in the graph by publication year (2010 onwards)" />
          <div className="panel p-4">
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={years} margin={{ left: -12, right: 4, top: 8 }}>
                <CartesianGrid stroke="#ebe7de" vertical={false} />
                <XAxis dataKey="year" {...axis} />
                <YAxis {...axis} axisLine={false} />
                <Tooltip
                  cursor={{ fill: '#f0ede5' }}
                  contentStyle={{ background: '#fffefb', border: '1px solid #cdc6b8', borderRadius: 6, fontSize: 12 }}
                />
                <Bar dataKey="papers" name="Papers" fill="#2d5b4a" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="lg:col-span-2">
          <SectionTitle title="Emerging topics" note="Share of papers since 2022 vs. before" />
          <div className="panel">
            {emerging.loading ? <Spinner /> : emerging.error ? <div className="p-3"><ErrorBox message={emerging.error} /></div> : (
              <table className="w-full text-sm">
                <thead className="caption border-b border-line text-left">
                  <tr><th className="px-4 py-2.5 font-semibold">Topic</th><th className="px-2 text-right font-semibold">Before</th><th className="px-4 text-right font-semibold">Since 2022</th></tr>
                </thead>
                <tbody>
                  {emerging.data?.map((t) => (
                    <tr key={t.topic} className="border-b border-line last:border-0">
                      <td className="px-4 py-2.5 text-ink">{t.topic}</td>
                      <td className="num px-2 text-right text-muted">{t.earlierSharePct}%</td>
                      <td className="num px-4 text-right">
                        <span className="text-ink">{t.recentSharePct}%</span>
                        <span className="ml-1.5 text-xs text-accent">+{t.changePts}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      <section className="grid gap-10 lg:grid-cols-2">
        <div>
          <SectionTitle title="Most influential papers" note="PageRank on the citation graph: cited by papers that are themselves influential" />
          <div className="panel px-5">
            {papers.loading ? <Spinner /> : papers.error ? <div className="py-3"><ErrorBox message={papers.error} /></div> : (
              <ol>
                {papers.data?.map((p, i) => (
                  <li key={p.id} className="flex gap-4 border-b border-line py-3 last:border-0">
                    <span className="num w-5 pt-0.5 font-serif text-sm text-faint">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <Link to={`/papers/${p.id}`} className="font-serif text-[15.5px] leading-snug text-ink hover:text-accent">{p.title}</Link>
                      <div className="mt-0.5 text-xs text-muted">{p.year}, cited by {p.internalCitations} papers in this graph and {fmt(p.citedBy)} overall</div>
                    </div>
                    <div className="num shrink-0 text-right text-sm text-accent" title="PageRank">{p.pagerank.toFixed(2)}</div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <div>
          <SectionTitle title="Central researchers" note="Weighted PageRank on the co-authorship network" />
          <div className="panel">
            {authors.loading ? <Spinner /> : authors.error ? <div className="p-3"><ErrorBox message={authors.error} /></div> : (
              <table className="w-full text-sm">
                <thead className="caption border-b border-line text-left">
                  <tr>
                    <th className="px-5 py-2.5 font-semibold">Researcher</th>
                    <th className="px-2 text-right font-semibold">Papers</th>
                    <th className="px-2 text-right font-semibold">Co-authors</th>
                    <th className="px-5 text-right font-semibold">PageRank</th>
                  </tr>
                </thead>
                <tbody>
                  {authors.data?.map((a) => (
                    <tr key={a.id} className="border-b border-line last:border-0">
                      <td className="px-5 py-2.5">
                        <Link to={`/explore?q=${encodeURIComponent(a.name)}&type=Author`} className="text-ink hover:text-accent">{a.name}</Link>
                        <div className="truncate text-xs text-muted">{a.institution ?? '—'}</div>
                      </td>
                      <td className="num px-2 text-right text-ink-2">{a.papers}</td>
                      <td className="num px-2 text-right text-ink-2">{a.coauthors}</td>
                      <td className="num px-5 text-right text-accent">{a.pagerank.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      <section>
        <SectionTitle title="Research clusters" note="Louvain communities on citation and semantic-similarity edges, labelled by their most frequent topics" />
        {clusters.loading ? <Spinner /> : clusters.error ? <ErrorBox message={clusters.error} /> : (
          <div className="grid gap-px overflow-hidden rounded-md border border-line bg-line md:grid-cols-2 xl:grid-cols-3">
            {clusters.data?.map((c) => (
              <div key={c.community} className="bg-surface p-5">
                <h3 className="font-serif text-[17px] leading-snug text-ink">{c.topics[0]}</h3>
                <p className="mt-1 text-xs text-muted">
                  {c.size} papers from {c.fromYear} to {c.toYear}
                  {c.topics.length > 1 && <>, also covering {c.topics.slice(1).join(' and ')}</>}
                </p>
                <ul className="mt-3 space-y-1.5 border-t border-line pt-3 text-[13px]">
                  {c.keyPapers.map((p) => (
                    <li key={p.id}>
                      <Link to={`/papers/${p.id}`} className="line-clamp-1 text-ink-2 hover:text-accent">{p.title} <span className="text-faint">({p.year})</span></Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <SectionTitle title="Recent and already influential" note="Papers published since 2023, ranked by citations" />
        {recent.loading ? <Spinner /> : recent.error ? <ErrorBox message={recent.error} /> : (
          <div className="grid gap-x-10 md:grid-cols-2">
            {recent.data?.map((p) => (
              <Link key={p.id} to={`/papers/${p.id}`} className="group flex items-start justify-between gap-4 border-b border-line py-3">
                <div className="min-w-0">
                  <div className="font-serif text-[15.5px] leading-snug text-ink group-hover:text-accent">{p.title}</div>
                  <div className="mt-0.5 truncate text-xs text-muted">
                    {p.authors.length ? `${p.authors.join(', ')}, ` : ''}{p.year}
                  </div>
                </div>
                <div className="num flex shrink-0 items-center gap-1 text-sm text-ink-2">
                  {fmt(p.citedBy)} <ArrowUpRight className="h-3.5 w-3.5 text-faint group-hover:text-accent" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
