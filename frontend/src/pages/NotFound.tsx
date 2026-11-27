import { Link } from 'react-router-dom'
import { usePageTitle } from '../lib/ui'

export default function NotFound() {
  usePageTitle('Not found')
  return (
    <div className="mx-auto max-w-lg py-20 text-center">
      <div className="caption mb-3">404</div>
      <h1 className="font-serif text-3xl text-ink">This page is not in the graph</h1>
      <p className="mt-3 text-ink-2">The link may be outdated, or the paper ID does not exist in this corpus.</p>
      <Link to="/" className="btn-primary mt-6">Back to overview</Link>
    </div>
  )
}
