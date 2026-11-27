import { Search } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { api, type SearchHit } from '../api/client'
import { useDebounced } from '../lib/ui'
import { LabelDot } from './common'

interface Props {
  placeholder?: string
  label: string
  onSelect: (hit: SearchHit) => void
  /** called when the user edits the text after choosing a result */
  onClear?: () => void
}

/** Autocomplete over the Neo4j full-text index (papers, authors, topics, …). */
export default function EntitySearch({ placeholder = 'Search papers, authors, topics, institutions…', label, onSelect, onClear }: Props) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [chosen, setChosen] = useState(false)
  const debounced = useDebounced(q, 200)
  const box = useRef<HTMLDivElement>(null)
  const listId = useId()

  useEffect(() => {
    let alive = true
    if (debounced.trim().length < 2) {
      Promise.resolve().then(() => alive && setHits([]))
      return
    }
    api
      .search(debounced, undefined, 10)
      .then((h) => {
        if (!alive) return
        setHits(h)
        setActive(0)
      })
      .catch(() => alive && setHits([]))
    return () => {
      alive = false
    }
  }, [debounced])

  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const choose = (h: SearchHit) => {
    onSelect(h)
    setQ(h.name)
    setChosen(true)
    setOpen(false)
  }

  const expanded = open && hits.length > 0

  return (
    <div ref={box} className="relative">
      <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-faint" />
      <input
        className="field pl-9"
        value={q}
        aria-label={label}
        placeholder={placeholder}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
          if (chosen) {
            setChosen(false)
            onClear?.()
          }
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && expanded) {
            e.preventDefault()
            setActive((a) => Math.min(a + 1, hits.length - 1))
          }
          if (e.key === 'ArrowUp' && expanded) {
            e.preventDefault()
            setActive((a) => Math.max(a - 1, 0))
          }
          if (e.key === 'Enter' && expanded && hits[active]) {
            e.preventDefault()
            choose(hits[active])
          }
          if (e.key === 'Escape') setOpen(false)
        }}
      />
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute z-30 mt-1 max-h-80 w-full overflow-auto rounded-md border border-line-strong bg-surface py-1 shadow-[0_8px_24px_-12px_rgba(28,32,30,0.25)]"
        >
          {hits.map((h, i) => (
            <li
              key={h.eid}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(h)}
              className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm ${i === active ? 'bg-sunken' : ''}`}
            >
              <span className="truncate text-ink">{h.name}</span>
              <span className="flex shrink-0 items-center gap-3 text-xs text-muted">
                {h.year && <span className="num">{h.year}</span>}
                <LabelDot label={h.label} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
