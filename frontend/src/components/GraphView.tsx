import cytoscape from 'cytoscape'
import type { Core, ElementDefinition } from 'cytoscape'
import fcose from 'cytoscape-fcose'
import { Maximize, Minus, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { GNode, Graph } from '../api/client'
import { LABEL_COLORS, labelColor } from '../lib/ui'

cytoscape.use(fcose)

const FONT = '"IBM Plex Sans", sans-serif'
const NONE: string[] = [] // stable default, so effects do not re-run on every render

const short = (s: string, n = 30) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

function nodeSize(n: GNode) {
  const pr = Number(n.properties.pagerank ?? 0)
  const base = n.label === 'Paper' ? 18 : n.label === 'Author' ? 16 : 13
  return Math.min(48, base + Math.sqrt(pr) * 9)
}

interface Props {
  graph: Graph
  height?: number | string
  highlight?: string[]
  selectedId?: string | null
  onSelect?: (node: GNode) => void
  onExpand?: (node: GNode) => void
}

export default function GraphView({ graph, height = 560, highlight = NONE, selectedId, onSelect, onExpand }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const cyRef = useRef<Core | null>(null)
  const handlers = useRef({ onSelect, onExpand })
  const [hidden, setHidden] = useState<string[]>([])

  useEffect(() => {
    handlers.current = { onSelect, onExpand }
  }, [onSelect, onExpand])

  // create once
  useEffect(() => {
    const cy = cytoscape({
      container: container.current,
      wheelSensitivity: 0.25,
      minZoom: 0.2,
      maxZoom: 2.5,
      style: [
        {
          selector: 'node',
          style: {
            'background-color': 'data(color)',
            width: 'data(size)',
            height: 'data(size)',
            label: 'data(short)',
            color: '#3a413d',
            'font-family': FONT,
            'font-size': 10,
            'text-valign': 'bottom',
            'text-margin-y': 5,
            'text-outline-color': '#fffefb',
            'text-outline-width': 2.5,
            'border-width': 1.5,
            'border-color': '#fffefb',
          },
        },
        { selector: 'node[label = "Keyword"]', style: { shape: 'round-rectangle', width: 10, height: 10 } },
        { selector: 'node[label = "Topic"]', style: { shape: 'hexagon' } },
        { selector: 'node[label = "Institution"]', style: { shape: 'diamond' } },
        { selector: 'node[label = "Venue"]', style: { shape: 'round-triangle' } },
        { selector: 'node.hl', style: { 'border-width': 3, 'border-color': '#1c201e', 'font-weight': 600, color: '#1c201e' } },
        { selector: 'node:selected', style: { 'border-width': 3.5, 'border-color': '#c9a227', 'font-weight': 600, color: '#1c201e' } },
        { selector: 'node.dim', style: { opacity: 0.25 } },
        {
          selector: 'edge',
          style: {
            width: 1,
            'line-color': '#cdc6b8',
            'target-arrow-color': '#cdc6b8',
            'target-arrow-shape': 'triangle',
            'arrow-scale': 0.6,
            'curve-style': 'bezier',
            'font-family': FONT,
            'font-size': 8,
            color: '#6a716b',
            'text-rotation': 'autorotate',
            'text-background-color': '#fffefb',
            'text-background-opacity': 1,
            'text-background-padding': '1px',
          },
        },
        { selector: 'edge[type = "COAUTHOR"], edge[type = "SIMILAR_TO"]', style: { 'target-arrow-shape': 'none' } },
        { selector: 'edge[type = "SIMILAR_TO"]', style: { 'line-style': 'dashed', 'line-dash-pattern': [4, 3], 'line-color': '#9db4a8' } },
        { selector: 'edge[type = "CITES"]', style: { 'line-color': '#8fa79b', 'target-arrow-color': '#8fa79b' } },
        { selector: 'edge.labeled, edge.hl, edge:selected', style: { label: 'data(type)' } },
        { selector: 'edge.hl', style: { width: 2.5, 'line-color': '#2d5b4a', 'target-arrow-color': '#2d5b4a' } },
        { selector: 'edge.dim', style: { opacity: 0.15 } },
      ],
    })
    cy.on('tap', 'node', (e) => handlers.current.onSelect?.(e.target.data('raw')))
    cy.on('dbltap', 'node', (e) => handlers.current.onExpand?.(e.target.data('raw')))
    // hover: emphasise a node's direct neighbourhood
    cy.on('mouseover', 'node', (e) => {
      const hood = e.target.closedNeighborhood()
      cy.elements().not(hood).addClass('dim')
    })
    cy.on('mouseout', 'node', () => cy.elements().removeClass('dim'))
    cyRef.current = cy
    // expose for end-to-end tests (read-only use)
    ;(container.current as HTMLDivElement & { _cy?: Core })._cy = cy
    const ro = new ResizeObserver(() => cy.resize())
    if (container.current) ro.observe(container.current)
    return () => {
      ro.disconnect()
      cy.destroy()
    }
  }, [])

  // sync data
  useEffect(() => {
    const cy = cyRef.current
    if (!cy) return
    const elements: ElementDefinition[] = [
      ...graph.nodes.map((n) => ({
        group: 'nodes' as const,
        data: { id: n.id, label: n.label, short: short(n.name), color: labelColor(n.label), size: nodeSize(n), raw: n },
      })),
      ...graph.edges.map((e) => ({
        group: 'edges' as const,
        data: { id: e.id, source: e.source, target: e.target, type: e.type },
      })),
    ]
    cy.elements().remove()
    cy.add(elements)
    if (graph.edges.length <= 30) cy.edges().addClass('labeled')
    cy.resize()
    // tiny graphs (e.g. a 3-hop path) should not be blown up to fill the canvas
    cy.one('layoutstop', () => {
      if (cy.zoom() > 1.3) {
        cy.zoom(1.3)
        cy.center()
      }
    })
    cy.layout({
      name: 'fcose',
      fit: true,
      animate: false,
      nodeRepulsion: 9000,
      idealEdgeLength: 95,
      padding: 40,
      randomize: true,
    } as cytoscape.LayoutOptions).run()
  }, [graph])

  // category filter
  useEffect(() => {
    const cy = cyRef.current
    if (!cy) return
    cy.nodes().forEach((n) => {
      n.style('display', hidden.includes(n.data('label')) ? 'none' : 'element')
    })
  }, [hidden, graph])

  // highlight (e.g. path results) and selection
  useEffect(() => {
    const cy = cyRef.current
    if (!cy) return
    cy.elements().removeClass('hl')
    highlight.forEach((id) => cy.getElementById(id).addClass('hl'))
    cy.nodes().unselect()
    if (selectedId) cy.getElementById(selectedId).select()
  }, [highlight, selectedId, graph])

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    graph.nodes.forEach((n) => (c[n.label] = (c[n.label] ?? 0) + 1))
    return c
  }, [graph])

  const zoomBy = (f: number) => {
    const cy = cyRef.current
    if (!cy) return
    cy.zoom({ level: cy.zoom() * f, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } })
  }

  return (
    <div className="relative overflow-hidden rounded-md border border-line bg-surface" style={{ height }} data-testid="graph-view">
      <div
        className="absolute inset-0 opacity-60"
        style={{ backgroundImage: 'radial-gradient(#e3ded3 1px, transparent 1px)', backgroundSize: '22px 22px' }}
      />
      {/* inline style: cytoscape's own stylesheet forces position:relative on its container */}
      <div
        ref={container}
        data-testid="graph-canvas"
        role="img"
        aria-label={`Graph with ${graph.nodes.length} nodes and ${graph.edges.length} relationships. Node details are shown in the panel beside it.`}
        style={{ position: 'absolute', inset: 0 }}
      />

      <div className="absolute top-3 left-3 flex flex-wrap gap-1 rounded-md border border-line bg-surface/95 p-1">
        {Object.keys(LABEL_COLORS)
          .filter((l) => counts[l])
          .map((l) => {
            const off = hidden.includes(l)
            return (
              <button
                key={l}
                aria-pressed={!off}
                title={off ? `Show ${l} nodes` : `Hide ${l} nodes`}
                onClick={() => setHidden((h) => (off ? h.filter((x) => x !== l) : [...h, l]))}
                className={`flex items-center gap-1.5 rounded px-2 py-1 text-xs transition-colors ${off ? 'text-faint line-through' : 'text-ink-2 hover:bg-sunken'}`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: off ? '#cdc6b8' : labelColor(l) }} />
                {l}
                <span className="num text-faint">{counts[l]}</span>
              </button>
            )
          })}
      </div>

      <div className="absolute right-3 bottom-3 flex flex-col overflow-hidden rounded-md border border-line bg-surface">
        <button aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(1.25)} className="p-2 text-ink-2 hover:bg-sunken">
          <Plus className="h-4 w-4" />
        </button>
        <button aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(0.8)} className="border-t border-line p-2 text-ink-2 hover:bg-sunken">
          <Minus className="h-4 w-4" />
        </button>
        <button aria-label="Fit graph" title="Fit to view" onClick={() => cyRef.current?.fit(undefined, 40)} className="border-t border-line p-2 text-ink-2 hover:bg-sunken">
          <Maximize className="h-4 w-4" />
        </button>
      </div>

      {graph.nodes.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">Nothing to show yet</div>
      )}
    </div>
  )
}
