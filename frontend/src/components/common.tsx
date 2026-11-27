import clsx from 'clsx'
import { AlertCircle, Loader2 } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { PaperCard as Paper } from '../api/client'
import { fmt, labelColor } from '../lib/ui'

export function PageHeader({
  title,
  children,
  actions,
}: {
  title: string
  children?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-6 border-b border-line pb-6">
      <div className="max-w-3xl">
        <h1 className="font-serif text-[34px] leading-tight font-medium tracking-tight text-ink">{title}</h1>
        {children && <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{children}</p>}
      </div>
      {actions}
    </header>
  )
}

export function SectionTitle({ title, note, right }: { title: string; note?: string; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <div>
        <h2 className="font-serif text-xl font-medium text-ink">{title}</h2>
        {note && <p className="mt-0.5 text-[13px] text-muted">{note}</p>}
      </div>
      {right}
    </div>
  )
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-2 px-1 py-4 text-sm text-muted">
      <Loader2 className="h-4 w-4 animate-spin" /> {label}
    </div>
  )
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-warn/25 bg-warn-soft px-3 py-2.5 text-sm text-warn">{children}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-muted">{children}</div>
}

export function Figure({ value, label, note }: { value: string; label: string; note?: string }) {
  return (
    <div className="px-5 py-4">
      <div className="num font-serif text-[30px] leading-none text-ink">{value}</div>
      <div className="mt-2 text-[13px] font-medium text-ink-2">{label}</div>
      {note && <div className="text-xs text-muted">{note}</div>}
    </div>
  )
}

export function LabelDot({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: labelColor(label) }} />
      {label}
    </span>
  )
}

export function PaperResult({
  paper,
  rank,
  scoreLabel,
  showSnippet = true,
}: {
  paper: Paper
  rank?: number
  scoreLabel?: string
  showSnippet?: boolean
}) {
  return (
    <article className="group flex gap-4 border-b border-line py-4 last:border-b-0" data-citations={paper.citedBy} data-year={paper.year}>
      {rank !== undefined && <div className="num w-6 shrink-0 pt-0.5 font-serif text-sm text-faint">{rank}</div>}
      <div className="min-w-0 flex-1">
        <Link to={`/papers/${paper.id}`} className="font-serif text-[17px] leading-snug text-ink group-hover:text-accent">
          {paper.title}
        </Link>
        <div className="mt-1 text-[13px] text-muted">
          {paper.authors.length > 0 && <>{paper.authors.join(', ')}{paper.authorCount > paper.authors.length && ' et al.'}, </>}
          {paper.year}
          {paper.venue && <>, <span className="italic">{paper.venue}</span></>}
        </div>
        {showSnippet && paper.snippet && <p className="mt-2 line-clamp-2 text-[13.5px] leading-relaxed text-ink-2">{paper.snippet}</p>}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {paper.topics.map((t) => (
            <span key={t} className="tag">{t}</span>
          ))}
        </div>
      </div>
      <dl className="w-28 shrink-0 space-y-1.5 text-right text-xs">
        <div>
          <dt className="text-faint">Citations</dt>
          <dd className="num text-sm text-ink">{fmt(paper.citedBy)}</dd>
        </div>
        {paper.score !== null && paper.score !== undefined && scoreLabel && (
          <div>
            <dt className="text-faint">{scoreLabel}</dt>
            <dd className="num text-sm text-accent">{typeof paper.score === 'number' && !Number.isInteger(paper.score) ? paper.score.toFixed(3) : paper.score}</dd>
          </div>
        )}
      </dl>
    </article>
  )
}

/** Arrow-key navigation for a group of buttons where only the active one is a tab stop. */
function arrowNav<T>(e: KeyboardEvent<HTMLElement>, keys: T[], current: T, onChange: (v: T) => void) {
  const i = keys.indexOf(current)
  let next = -1
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % keys.length
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + keys.length) % keys.length
  if (e.key === 'Home') next = 0
  if (e.key === 'End') next = keys.length - 1
  if (next < 0) return
  e.preventDefault()
  onChange(keys[next])
  const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('button')
  buttons[next]?.focus()
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: T; label: string; count?: number }[]
  value: T
  onChange: (t: T) => void
}) {
  return (
    <div
      role="tablist"
      className="flex flex-wrap gap-5 border-b border-line"
      onKeyDown={(e) => arrowNav(e, tabs.map((t) => t.key), value, onChange)}
    >
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={value === t.key}
          tabIndex={value === t.key ? 0 : -1}
          onClick={() => onChange(t.key)}
          className={clsx(
            '-mb-px border-b-2 pt-1 pb-2.5 text-sm transition-colors',
            value === t.key ? 'border-accent font-medium text-ink' : 'border-transparent text-muted hover:text-ink',
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="num ml-1.5 text-xs text-faint">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { key: T; label: string; icon?: ReactNode }[]
  value: T
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-md border border-line-strong bg-surface p-0.5"
      onKeyDown={(e) => arrowNav(e, options.map((o) => o.key), value, onChange)}
    >
      {options.map((o) => (
        <button
          key={o.key}
          role="radio"
          aria-checked={value === o.key}
          tabIndex={value === o.key ? 0 : -1}
          onClick={() => onChange(o.key)}
          className={clsx(
            'inline-flex items-center gap-1.5 rounded-[5px] px-3 py-1.5 text-sm transition-colors',
            value === o.key ? 'bg-accent text-white' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  )
}
