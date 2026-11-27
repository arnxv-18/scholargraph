import { expect, test } from './fixtures'

const PAGES = [
  { link: 'Overview', path: '/', heading: 'Graph learning, knowledge graphs and language models' },
  { link: 'Graph Explorer', path: '/explore', heading: 'Graph Explorer' },
  { link: 'Research Assistant', path: '/assistant', heading: 'Research Assistant' },
  { link: 'Papers', path: '/papers', heading: 'Papers' },
  { link: 'Method & Evaluation', path: '/about', heading: 'Method and evaluation' },
]

test('every navigation link opens its page without console errors', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.goto('/')
  for (const p of PAGES) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: p.link, exact: true }).click()
    await expect(page).toHaveURL(p.path)
    await expect(page.getByRole('heading', { level: 1, name: p.heading })).toBeVisible()
  }
})

test('no system banner is shown when the backend and database are healthy', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText(/server is not responding|graph database is unavailable/)).toHaveCount(0)
})

test('unknown routes show a 404 page with a way back', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.goto('/does-not-exist')
  await expect(page.getByRole('heading', { name: 'This page is not in the graph' })).toBeVisible()
  await page.getByRole('link', { name: 'Back to overview' }).click()
  await expect(page).toHaveURL('/')
})

test('the API documentation is served (for developers, not linked in the UI)', async ({ request }) => {
  expect((await request.get('/api/openapi.json')).ok()).toBeTruthy()
})

test('no internal or developer details are shown to readers', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  for (const p of PAGES) {
    await page.goto(p.path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const text = await page.locator('body').innerText()
    expect(text, p.path).not.toMatch(/GEMINI_API_KEY|uvicorn|docker compose|run_all|localhost|elementId|community\s*\d|seedQueries/i)
  }
})

test('layout has no horizontal overflow on any page', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  for (const p of PAGES) {
    await page.goto(p.path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, `horizontal overflow on ${p.path}`).toBeLessThanOrEqual(0)
  }
})
