import clsx from 'clsx'
import { useEffect } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { ConversationProvider, HealthProvider, useHealth } from './lib/state'
import About from './pages/About'
import Assistant from './pages/Assistant'
import Dashboard from './pages/Dashboard'
import Explorer from './pages/Explorer'
import NotFound from './pages/NotFound'
import PaperDetail from './pages/PaperDetail'
import Papers from './pages/Papers'

const NAV = [
  { to: '/', label: 'Overview' },
  { to: '/explore', label: 'Graph Explorer' },
  { to: '/assistant', label: 'Research Assistant' },
  { to: '/papers', label: 'Papers' },
  { to: '/about', label: 'Method & Evaluation' },
]

export default function App() {
  return (
    <HealthProvider>
      <ConversationProvider>
        <Shell />
      </ConversationProvider>
    </HealthProvider>
  )
}

/** Start each new page at the top (React Router keeps the old scroll position). */
function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

function Shell() {
  const health = useHealth()
  return (
      <div className="flex min-h-screen flex-col">
        <ScrollToTop />
        <header className="sticky top-0 z-40 border-b border-line bg-paper/95 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-[1320px] items-center gap-8 px-6">
            <Link to="/" className="flex items-center gap-2.5">
              <img src="/favicon.svg" className="h-6 w-6" alt="" />
              <span className="font-serif text-[19px] font-semibold tracking-tight text-ink">ScholarGraph</span>
            </Link>
            <nav aria-label="Main" className="flex h-full items-stretch gap-6 overflow-x-auto [scrollbar-width:none]">
              {NAV.map(({ to, label }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/'}
                  className={({ isActive }) =>
                    clsx(
                      '-mb-px flex items-center border-b-2 text-sm whitespace-nowrap transition-colors',
                      isActive ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink',
                    )
                  }
                >
                  {label}
                </NavLink>
              ))}
            </nav>
          </div>
        </header>

        {health && health.database !== 'ok' && (
          <div role="alert" className="border-b border-danger/30 bg-danger-soft px-6 py-2 text-center text-sm text-danger">
            {health.database === 'api-unreachable'
              ? 'ScholarGraph’s server is not responding, so no data can be loaded. Check that the backend is running, then reload the page.'
              : 'The graph database is unavailable, so no data can be loaded. Check that Neo4j is running, then reload the page.'}
          </div>
        )}

        <main className="mx-auto w-full max-w-[1320px] flex-1 px-6 py-10">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/explore" element={<Explorer />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/papers" element={<Papers />} />
            <Route path="/papers/:id" element={<PaperDetail />} />
            <Route path="/about" element={<About />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>

        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-[1320px] flex-wrap justify-between gap-2 px-6 py-5 text-xs text-muted">
            <span>Research data from OpenAlex, released under CC0.</span>
            <span>ScholarGraph, a graph database project</span>
          </div>
        </footer>
      </div>
  )
}
