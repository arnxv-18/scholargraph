/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, type Health, type QueryResult, type ResearchResult } from '../api/client'

// ------------------------------------------------------------------ health
const HealthContext = createContext<Health | null>(null)

/** Backend status; `null` while the first check is still running. */
export const useHealth = () => useContext(HealthContext)

export function HealthProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null)
  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => setHealth({ database: 'api-unreachable', ai_enabled: false, llm_model: null }))
  }, [])
  return <HealthContext.Provider value={health}>{children}</HealthContext.Provider>
}

// ------------------------------------------------------- assistant history
export type AssistantMode = 'graph' | 'research'
export type Turn = {
  id: number
  mode: AssistantMode
  question: string
  status: 'pending' | 'done' | 'error'
  graph?: QueryResult
  research?: ResearchResult
  error?: string
}

const STORAGE_KEY = 'scholargraph.conversation.v1'

function loadTurns(): Turn[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    // a request that was still running when the tab closed cannot be resumed
    return raw ? (JSON.parse(raw) as Turn[]).filter((t) => t.status !== 'pending') : []
  } catch {
    return []
  }
}

interface Conversation {
  turns: Turn[]
  busy: boolean
  ask: (mode: AssistantMode, question: string) => number | null
  clear: () => void
}

const ConversationContext = createContext<Conversation | null>(null)

export function useConversation() {
  const c = useContext(ConversationContext)
  if (!c) throw new Error('useConversation must be used inside ConversationProvider')
  return c
}

/**
 * Keeps the assistant conversation above the page routes, so an answer that is
 * still being generated is not lost when the user switches to another page.
 */
export function ConversationProvider({ children }: { children: ReactNode }) {
  const [turns, setTurns] = useState<Turn[]>(loadTurns)
  const busy = turns.some((t) => t.status === 'pending')

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(turns.slice(-20)))
    } catch {
      /* storage unavailable: the history is kept for this visit only */
    }
  }, [turns])

  const ask = useCallback(
    (mode: AssistantMode, question: string) => {
      const q = question.trim()
      if (q.length < 3 || busy) return null
      const id = Date.now()
      setTurns((t) => [...t, { id, mode, question: q, status: 'pending' }])
      const request = mode === 'graph' ? api.askGraph(q).then((graph) => ({ graph })) : api.research(q).then((research) => ({ research }))
      request
        .then((patch) => setTurns((t) => t.map((x) => (x.id === id ? { ...x, ...patch, status: 'done' } : x))))
        .catch((e: Error) => setTurns((t) => t.map((x) => (x.id === id ? { ...x, status: 'error', error: e.message } : x))))
      return id
    },
    [busy],
  )

  const clear = useCallback(() => setTurns([]), [])

  return <ConversationContext.Provider value={{ turns, busy, ask, clear }}>{children}</ConversationContext.Provider>
}
