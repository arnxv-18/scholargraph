// Typed client for the ScholarGraph FastAPI backend.

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Props = Record<string, any>

export interface GNode {
  id: string
  label: string
  name: string
  properties: Props
}
export interface GEdge {
  id: string
  source: string
  target: string
  type: string
  properties: Props
}
export interface Graph {
  nodes: GNode[]
  edges: GEdge[]
}

export interface Health {
  database: string
  ai_enabled: boolean
  llm_model: string | null
}

export interface Overview {
  nodes: Record<string, number>
  relationships: Record<string, number>
  total_nodes: number
  total_relationships: number
  global_citations: number
  papers_per_year: { year: number; papers: number }[]
  top_topics: { topic: string; papers: number }[]
  top_countries: { country: string; papers: number }[]
}

export interface InfluentialPaper {
  id: string
  title: string
  year: number
  pagerank: number
  citedBy: number
  internalCitations: number
}

export interface TopAuthor {
  id: string
  name: string
  institution: string | null
  papers: number
  citations: number
  coauthors: number
  pagerank: number
  community: number
}

export interface Community {
  community: number
  size: number
  topics: string[]
  keyPapers: { id: string; title: string; year: number }[]
  fromYear: number
  toYear: number
}

export interface SearchHit {
  eid: string
  label: string
  name: string
  id: string | null
  year: number | null
}

export interface PaperCard {
  id: string
  title: string
  year: number
  citedBy: number
  pagerank: number
  authors: string[]
  authorCount: number
  topics: string[]
  venue: string | null
  snippet: string | null
  score: number | null
}

export interface EmergingTopic {
  topic: string
  recent: number
  earlier: number
  recentSharePct: number
  earlierSharePct: number
  changePts: number
}

export interface RecentPaper {
  id: string
  title: string
  year: number
  citedBy: number
  authors: string[]
  topic: string | null
}

export interface PaperDetail {
  id: string
  eid: string
  title: string
  abstract: string
  year: number
  doi: string | null
  citedBy: number
  url: string
  pagerank: number
  community: number
  expanded: boolean
  venue: string | null
  authors: { id: string; name: string; institution: string | null; position: string }[]
  topics: { name: string; field: string; score: number }[]
  keywords: string[]
  citesCount: number
  citedByCount: number
}

export interface Related {
  similar: PaperCard[]
  coupled: PaperCard[]
  cocited: PaperCard[]
  cites: PaperCard[]
  citedBy: PaperCard[]
}

export interface NodeDetail extends GNode {
  degree: { type: string; count: number }[]
}

export interface QueryResult {
  question?: string
  ok?: boolean
  cypher: string
  reasoning?: string
  answer?: string
  error?: string
  attempts?: { cypher: string; error: string }[]
  columns: string[]
  rows: Props[]
  graph: Graph
  row_count?: number
  elapsed_ms?: number
  model?: string | null
}

export interface ResearchResult {
  question: string
  answer: string
  model?: string | null
  sources: {
    id: string
    title: string
    year: number
    authors: string[]
    topics: string[]
    venue: string | null
    citedBy: number
    citedInCorpus: number
    score: number
  }[]
}

/** Measured results written by backend/evaluation/run_all.py (fields may be missing in older files). */
export interface Evaluation {
  generated_at?: string
  graph?: { nodes: Record<string, number>; relationships: Record<string, number> }
  settings?: { query_timeout_s: number; max_query_rows: number; graph_vs_sql_runs: number; graph_vs_sql_starts: number }
  semantic_search?: { k: number; queries: number; precision_at_k: number; keyword_precision_at_k: number }
  text_to_cypher?: { model: string; questions: number; validity_rate: number; execution_accuracy: number } | null
  guard?: { blocked: number; unsafe_total: number; allowed: number; safe_total: number }
  graph_vs_relational?: {
    name: string
    results_identical: boolean
    neo4j_ms: number
    neo4j_server_ms: number
    sqlite_ms: number
    cypher_lines: number
    sql_lines: number
    sql_joins: number
  }[]
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, detail)
  }
  return res.json() as Promise<T>
}

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  })
  return p.toString()
}

export const api = {
  health: () => request<Health>('/health'),
  overview: () => request<Overview>('/stats/overview'),
  influentialPapers: (limit = 10) => request<InfluentialPaper[]>(`/analytics/influential-papers?limit=${limit}`),
  topAuthors: (limit = 10) => request<TopAuthor[]>(`/analytics/top-authors?limit=${limit}`),
  communities: (limit = 9) => request<Community[]>(`/analytics/communities?limit=${limit}`),
  emergingTopics: (limit = 6) => request<EmergingTopic[]>(`/analytics/emerging-topics?limit=${limit}`),
  recentPapers: (limit = 6) => request<RecentPaper[]>(`/analytics/recent-papers?limit=${limit}`),
  evaluation: () => request<Evaluation>('/evaluation'),

  search: (q: string, types?: string[], limit = 10) =>
    request<SearchHit[]>(`/search?${qs({ q, types: types?.join(','), limit })}`),
  neighborhood: (eid: string, limit = 50, similar = true) =>
    request<Graph>(`/graph/neighborhood?${qs({ eid, limit, similar })}`),
  node: (eid: string) => request<NodeDetail>(`/graph/node?${qs({ eid })}`),
  path: (source: string, target: string, maxHops = 6) =>
    request<Graph & { hops: number | null; paths: number }>(
      `/graph/path?${qs({ source, target, max_hops: maxHops })}`,
    ),

  searchPapers: (p: { q: string; mode: string; yearFrom?: number; yearTo?: number; topic?: string; sort?: string; limit?: number }) =>
    request<PaperCard[]>(
      `/papers/search?${qs({ q: p.q, mode: p.mode, year_from: p.yearFrom, year_to: p.yearTo, topic: p.topic, sort: p.sort, limit: p.limit ?? 20 })}`,
    ),
  topics: () => request<string[]>('/papers/topics'),
  paper: (id: string) => request<PaperDetail>(`/papers/${encodeURIComponent(id)}`),
  related: (id: string) => request<Related>(`/papers/${encodeURIComponent(id)}/related`),

  askGraph: (question: string) =>
    request<QueryResult>('/ai/query', { method: 'POST', body: JSON.stringify({ question }) }),
  research: (question: string) =>
    request<ResearchResult>('/ai/research', { method: 'POST', body: JSON.stringify({ question }) }),
  explainPaper: (id: string) =>
    request<{ explanation: string }>(`/ai/explain-paper/${encodeURIComponent(id)}`, { method: 'POST' }),
  runCypher: (cypher: string) =>
    request<QueryResult>('/cypher/run', { method: 'POST', body: JSON.stringify({ cypher }) }),
}
