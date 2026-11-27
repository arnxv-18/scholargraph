import { expect, test } from './fixtures'

/** Remaining buttons and links that the page-level specs do not already exercise. */

test('paper page: external links and the AI explanation button', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.route('**/api/health', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ database: 'ok', ai_enabled: true, llm_model: 'test' }) }),
  )
  await page.route('**/api/ai/explain-paper/**', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ paper_id: 'W2766453196', explanation: '**Research context**\n\nGraph attention builds on graph convolutions.' }) }),
  )
  await page.goto('/papers/W2766453196')
  const doi = page.getByRole('link', { name: 'DOI' })
  await expect(doi).toHaveAttribute('href', /^https:\/\/doi\.org\//)
  await expect(doi).toHaveAttribute('target', '_blank')
  await expect(page.getByRole('link', { name: 'OpenAlex' })).toHaveAttribute('href', 'https://openalex.org/W2766453196')
  await page.getByRole('button', { name: 'Explain with AI' }).click()
  await expect(page.getByText('Graph attention builds on graph convolutions.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeVisible()
  // author links open the explorer on that author
  const author = page.locator('header a.link').first()
  const name = (await author.textContent())!.trim()
  await author.click()
  await expect(page.getByRole('complementary', { name: 'Node details' }).getByRole('heading')).toHaveText(name)
})

test('paper page: back link returns to the paper list', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.goto('/papers/W2766453196')
  await page.getByRole('link', { name: 'Papers', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Papers' })).toBeVisible()
})

test('assistant: suggested questions send a request in the selected mode', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const calls: string[] = []
  await page.route('**/api/ai/**', (r) => {
    calls.push(new URL(r.request().url()).pathname)
    const body = r.request().url().includes('/research')
      ? { question: 'q', answer: 'Answer.', sources: [] }
      : { ok: true, question: 'q', cypher: 'MATCH (n) RETURN n LIMIT 1', answer: 'Answer.', attempts: [], columns: [], rows: [], graph: { nodes: [], edges: [] } }
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.goto('/assistant')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByRole('button', { name: /most prolific authors/ }).click()
  await expect(page.getByText('Answer.').first()).toBeVisible()
  await page.getByRole('radio', { name: 'Literature Q&A' }).click()
  await expect(page.getByRole('button', { name: /link prediction/ })).toBeVisible()
  await page.getByRole('button', { name: /link prediction/ }).click()
  await expect.poll(() => calls).toEqual(['/api/ai/query', '/api/ai/research'])
  // history entries scroll to their answer
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.getByRole('button', { name: /most prolific authors/ }).last().click()
  await expect(page.getByRole('heading', { level: 3, name: /most prolific authors/ })).toBeInViewport()
})

test('assistant: Cypher console can be shown and hidden', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.goto('/assistant')
  const toggle = page.getByRole('button', { name: /Cypher console/ })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(page.getByRole('textbox', { name: 'Cypher query' })).toBeVisible()
  await toggle.click()
  await expect(page.getByRole('textbox', { name: 'Cypher query' })).toHaveCount(0)
})

test('explorer: mode switch and OpenAlex link in the details panel', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.goto('/explore')
  const panel = page.getByRole('complementary', { name: 'Node details' })
  await expect(panel.getByRole('heading')).toHaveText('Graph Attention Networks')
  await expect(panel.getByRole('link', { name: 'Open in OpenAlex' })).toHaveAttribute('href', /openalex\.org\/W/)
  await page.getByRole('radio', { name: 'Find a connection' }).click()
  await expect(page.getByRole('combobox', { name: 'Connection start' })).toBeVisible()
  await page.getByRole('radio', { name: 'Neighbourhood' }).click()
  await expect(page.getByRole('combobox', { name: 'Search the graph' })).toBeVisible()
})

test('papers: switching back from keyword to semantic mode re-runs the search', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.goto('/papers')
  await page.getByRole('textbox', { name: 'Search papers' }).fill('graph attention')
  await page.getByRole('radio', { name: 'Keyword' }).click()
  await expect(page.locator('article').first()).toContainText('BM25')
  await page.getByRole('radio', { name: 'Semantic' }).click()
  await expect(page.locator('article').first()).toContainText('Relevance')
})
