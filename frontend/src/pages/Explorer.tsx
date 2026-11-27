import { ArrowRight, ExternalLink, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, type GNode, type Graph, type NodeDetail, type SearchHit } from '../api/client'
import { Empty, ErrorBox, LabelDot, Notice, Segmented, Spinner } from '../components/common'
import EntitySearch from '../components/EntitySearch'
import GraphView from '../components/GraphView'
import { usePageTitle } from '../lib/ui'

const merge = (a: Graph, b: Graph): Graph => {
  const nodes = new Map(a.nodes.map((n) => [n.id, n]))
  b.nodes.forEach((n) => nodes.set(n.id, n))
  const edges = new Map(a.edges.map((e) => [e.id, e]))
  b.edges.forEach((e) => edges.set(e.id, e))
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}

type Mode = 'neighbourhood' | 'connection'

/** Node properties worth showing to a reader, with readable names (internal ids are left out). */
const FIELDS: [string, string][] = [
  ['year', 'Year'],
  ['citedBy', 'Citations'],
  ['pagerank', 'PageRank'],
  ['type', 'Type'],
  ['country', 'Country'],
  ['field', 'Field'],
  ['subfield', 'Subfield'],
]

const REL_NAMES: Record<string, string> = {
  CITES: 'Citations',
  WROTE: 'Authorship',
  COAUTHOR: 'Co-authors',
  ABOUT: 'Topics',
  HAS_KEYWORD: 'Keywords',
  PUBLISHED_IN: 'Venue',
  AFFILIATED_WITH: 'Affiliations',
  SIMILAR_TO: 'Similar papers',
}

export default function Explorer() {
  usePageTitle('Graph Explorer')
  const [params] = useSearchParams()
  const [mode, setMode] = useState<Mode>('neighbourhood')
  const [graph, setGraph] = useState<Graph>({ nodes: [], edges: [] })
  const [selected, setSelected] = useState<NodeDetail | null>(null)
  const [highlight, setHighlight] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [source, setSource] = useState<SearchHit | null>(null)
  const [target, setTarget] = useState<SearchHit | null>(null)
  const [pathInfo, setPathInfo] = useState<string | null>(null)
  const [similar, setSimilar] = useState(true)
  const [focusEid, setFocusEid] = useState<string | null>(null)

  // Only the most recent request may update the page, so a slow earlier response
  // cannot overwrite what the user asked for afterwards.
  const graphRequest = useRef(0)
  const nodeRequest = useRef(0)

  const select = useCallback((eid: string) => {
    const id = ++nodeRequest.current
    api
      .node(eid)
      .then((n) => id === nodeRequest.current && setSelected(n))
      .catch(() => id === nodeRequest.current && setSelected(null))
  }, [])

  const load = useCallback(
    async (eid: string, how: 'replace' | 'merge' = 'replace') => {
      const id = ++graphRequest.current
      setLoading(true)
      setError(null)
      try {
        const g = await api.neighborhood(eid, 50, similar)
        if (id !== graphRequest.current) return
        setGraph((prev) => (how === 'merge' ? merge(prev, g) : g))
        if (how === 'replace') {
          setHighlight([eid])
          setFocusEid(eid)
        }
        setPathInfo(null)
        select(eid)
      } catch (e) {
        if (id === graphRequest.current) setError((e as Error).message)
      } finally {
        if (id === graphRequest.current) setLoading(false)
      }
    },
    [select, similar],
  )

  // initial graph: from ?eid / ?q, otherwise a well-known GNN paper
  useEffect(() => {
    const eid = params.get('eid')
    if (eid) {
      load(eid)
      return
    }
    const q = params.get('q') ?? 'Graph Attention Networks'
    const type = params.get('type') ?? 'Paper'
    const id = ++graphRequest.current
    setLoading(true)
    api
      .search(q, [type], 1)
      .then((h) => {
        if (id !== graphRequest.current) return
        if (h[0]) load(h[0].eid)
        else {
          setError(`Nothing in the graph matches “${q}”.`)
          setLoading(false)
        }
      })
      .catch((e: Error) => {
        if (id !== graphRequest.current) return
        setError(e.message)
        setLoading(false)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  // re-query when the similarity toggle changes
  useEffect(() => {
    if (focusEid && mode === 'neighbourhood') load(focusEid)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [similar])

  const changeMode = (m: Mode) => {
    setMode(m)
    // the search boxes are recreated empty, so forget earlier choices
    setSource(null)
    setTarget(null)
    setPathInfo(null)
  }

  const findPath = async () => {
    if (!source || !target) return
    const id = ++graphRequest.current
    setLoading(true)
    setError(null)
    try {
      const res = await api.path(source.eid, target.eid)
      if (id !== graphRequest.current) return
      if (!res.paths) {
        setPathInfo(`No connection within 6 steps between “${source.name}” and “${target.name}”.`)
        return
      }
      setGraph({ nodes: res.nodes, edges: res.edges })
      setHighlight([source.eid, target.eid, ...res.edges.map((e) => e.id)])
      const steps = `${res.hops} step${res.hops === 1 ? '' : 's'}`
      setPathInfo(
        res.paths > 1
          ? `${res.paths} shortest paths of ${steps} connect “${source.name}” and “${target.name}”.`
          : `The shortest path from “${source.name}” to “${target.name}” takes ${steps}.`,
      )
      select(source.eid)
    } catch (e) {
      if (id === graphRequest.current) setError((e as Error).message)
    } finally {
      if (id === graphRequest.current) setLoading(false)
    }
  }

  const onExpand = (n: GNode) => load(n.id, 'merge')

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-serif text-[30px] leading-tight font-medium tracking-tight text-ink">Graph Explorer</h1>
        <p className="max-w-xl text-[13px] leading-relaxed text-muted">
          Click a node to inspect it, double-click to expand it, hover to highlight its neighbours. Toggle categories in the
          legend, and use <em>Find a connection</em> to trace how two entities are linked.
        </p>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented
          label="Exploration mode"
          value={mode}
          onChange={changeMode}
          options={[
            { key: 'neighbourhood', label: 'Neighbourhood' },
            { key: 'connection', label: 'Find a connection' },
          ]}
        />
        <div className="min-w-[300px] flex-1">
          {mode === 'neighbourhood' ? (
            <EntitySearch label="Search the graph" onSelect={(h) => load(h.eid)} />
          ) : (
            <div className="grid items-center gap-2 md:grid-cols-[1fr_auto_1fr_auto]">
              <EntitySearch label="Connection start" placeholder="From: an author, paper or topic" onSelect={setSource} onClear={() => setSource(null)} />
              <ArrowRight className="mx-auto h-4 w-4 text-faint" />
              <EntitySearch label="Connection end" placeholder="To: another author, paper or topic" onSelect={setTarget} onClear={() => setTarget(null)} />
              <button className="btn-primary" disabled={!source || !target || loading} onClick={findPath}>
                Trace path
              </button>
            </div>
          )}
        </div>
        {mode === 'neighbourhood' && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-2 select-none" title="Show links between papers with similar content">
            <input type="checkbox" className="accent-accent" checked={similar} onChange={(e) => setSimilar(e.target.checked)} />
            Similarity edges
          </label>
        )}
      </div>

      {loading && <div className="-mt-2 mb-1"><Spinner label="Loading the graph…" /></div>}
      {error && <div className="mb-3"><ErrorBox message={error} /></div>}
      {pathInfo && <div className="mb-3"><Notice>{pathInfo}</Notice></div>}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <GraphView
          graph={graph}
          height="max(540px, calc(100vh - 300px))"
          highlight={highlight}
          selectedId={selected?.id}
          onSelect={(n) => select(n.id)}
          onExpand={onExpand}
        />
        <NodePanel node={selected} onExpand={(id) => load(id, 'merge')} onFocus={(id) => load(id)} />
      </div>
    </div>
  )
}

function NodePanel({ node, onExpand, onFocus }: { node: NodeDetail | null; onExpand: (id: string) => void; onFocus: (id: string) => void }) {
  if (!node) return <div className="panel"><Empty>Select a node to see its details.</Empty></div>
  const p = node.properties
  const fmtVal = (key: string, v: unknown) => {
    if (typeof v !== 'number' || key === 'year') return String(v)
    return Number.isInteger(v) ? v.toLocaleString('en') : v.toFixed(2)
  }
  const facts = FIELDS.filter(([k]) => p[k] !== null && p[k] !== undefined && p[k] !== '')
  return (
    <aside aria-label="Node details" className="panel flex h-[max(540px,calc(100vh-300px))] flex-col overflow-hidden">
      <div className="border-b border-line p-5">
        <LabelDot label={node.label} />
        <h2 className="mt-2 font-serif text-xl leading-snug text-ink">{node.name}</h2>
      </div>
      <div className="flex-1 space-y-5 overflow-auto p-5">
        {p.abstract && <p className="text-[13px] leading-relaxed text-ink-2">{p.abstract}</p>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          {facts.map(([k, label]) => (
            <div key={k}>
              <dt className="caption">{label}</dt>
              <dd className="num mt-0.5 truncate text-ink">{fmtVal(k, p[k])}</dd>
            </div>
          ))}
        </dl>
        <div>
          <div className="caption mb-2">Connections in the graph</div>
          <ul className="space-y-1 text-sm">
            {node.degree.map((d) => (
              <li key={d.type} className="flex justify-between border-b border-dashed border-line pb-1">
                <span className="text-ink-2">{REL_NAMES[d.type] ?? d.type}</span>
                <span className="num text-ink">{d.count}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line p-4">
        <button className="btn-primary" onClick={() => onExpand(node.id)}>Expand</button>
        <button className="btn-secondary" onClick={() => onFocus(node.id)}><RotateCcw className="h-3.5 w-3.5" /> Focus</button>
        {node.label === 'Paper' && p.id && <Link className="btn-secondary" to={`/papers/${p.id}`}>Paper page</Link>}
        {p.url && (
          <a className="btn-quiet" href={p.url} target="_blank" rel="noreferrer" aria-label="Open in OpenAlex">
            <ExternalLink className="h-3.5 w-3.5" /> OpenAlex
          </a>
        )}
      </div>
    </aside>
  )
}
