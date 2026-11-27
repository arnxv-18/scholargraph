import { useEffect, useState } from 'react'

// Muted, print-like category colours that stay distinguishable on ivory.
export const LABEL_COLORS: Record<string, string> = {
  Paper: '#2d5b4a',
  Author: '#b0603a',
  Topic: '#3f6a86',
  Institution: '#a3852f',
  Venue: '#7b5a86',
  Keyword: '#8f948d',
}

export const labelColor = (label: string) => LABEL_COLORS[label] ?? '#8f948d'

export const fmt = (n: number | null | undefined) =>
  n === null || n === undefined ? '–' : new Intl.NumberFormat('en', { notation: n >= 100000 ? 'compact' : 'standard' }).format(n)

/** Minimal async-state hook: { data, error, loading } for a promise factory.
 *  `loading` is derived from whether the stored result belongs to the current deps. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const key = JSON.stringify(deps)
  const [state, setState] = useState<{ key?: string; data?: T; error?: string }>({})
  useEffect(() => {
    let alive = true
    fn()
      .then((data) => alive && setState({ key, data }))
      .catch((e: Error) => alive && setState({ key, error: e.message }))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const loading = state.key !== key
  return { data: loading ? undefined : state.data, error: loading ? undefined : state.error, loading }
}

export function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** Sets the browser tab title for the current page. */
export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} | ScholarGraph` : 'ScholarGraph'
  }, [title])
}
