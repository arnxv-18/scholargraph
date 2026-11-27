import { expect, test } from './fixtures'

test('API unreachable: clear banner and error states instead of a blank page', async ({ page, allowConsoleErrors }) => {
  allowConsoleErrors()
  await page.route((url) => url.pathname.startsWith('/api/'), (r) => r.abort('connectionrefused'))
  await page.goto('/')
  await expect(page.getByText(/server is not responding/)).toBeVisible()
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
})

test('database down: banner tells the user to start Neo4j', async ({ page, allowConsoleErrors }) => {
  allowConsoleErrors()
  await page.route('**/api/health', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ database: 'unavailable: ServiceUnavailable', ai_enabled: true, llm_model: 'x' }) }),
  )
  await page.route('**/api/stats/overview', (r) =>
    r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Neo4j is not reachable. Is the database running?' }) }),
  )
  await page.goto('/')
  await expect(page.getByText(/graph database is unavailable/)).toBeVisible()
  await expect(page.getByText('Neo4j is not reachable. Is the database running?')).toBeVisible()
})

test('server error on the paper page is shown, not swallowed', async ({ page, allowConsoleErrors }) => {
  allowConsoleErrors()
  await page.route('**/api/papers/W2766453196', (r) =>
    r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'Query failed: boom' }) }),
  )
  await page.goto('/papers/W2766453196')
  await expect(page.getByRole('alert')).toContainText('Query failed: boom')
})
